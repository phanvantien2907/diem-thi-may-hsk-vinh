import assert from "node:assert/strict";
import test from "node:test";

import {
  OCRScannerStore,
  OCRUploadAbortedError,
  buildOCRWebSocketUrl,
  getCachedOCRResultByTaskId,
  isOCRUploadAbortedError,
  normalizeOCRDateToISO,
  processOCRWebSocketFrame,
  requestGuestOrUserWsTicket,
  syncOCRJobOnWebSocketOpen,
  uploadOCRDocumentFile,
  inferGenderFromOCR,
  matchWardByName,
  type OCRResultData,
} from "../useOCRScanner.ts";
import {
  DEFAULT_VINH_WARDS,
  mergeStandardWardsFallback,
} from "../../lib/constants/locations.ts";

test("buildOCRWebSocketUrl builds ws URL for guest mode without ticket and with ticket", () => {
  assert.equal(
    buildOCRWebSocketUrl("http://localhost:8080", null, "task-123"),
    "ws://localhost:8080/ws?task_id=task-123"
  );

  assert.equal(
    buildOCRWebSocketUrl("https://api.example.com/api/v1", "guest_ticket_123"),
    "wss://api.example.com/api/v1/ws?ticket=guest_ticket_123"
  );
});

test("requestGuestOrUserWsTicket works in guest mode (token = null) without Authorization header", async () => {
  let capturedHeaders: Record<string, string> | undefined;

  const mockFetch: typeof fetch = async (_input, init) => {
    capturedHeaders = (init?.headers as Record<string, string>) ?? {};
    return new Response(
      JSON.stringify({
        success: true,
        data: { ticket: "guest-ws-ticket-abc", expires_in: 30 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const result = await requestGuestOrUserWsTicket(
    "http://localhost:8080",
    null,
    mockFetch
  );

  assert.equal(result.ticket, "guest-ws-ticket-abc");
  assert.equal(result.isGuest, true);
  assert.equal(result.status, 200);
  assert.equal(capturedHeaders?.Authorization, undefined);
});

test("requestGuestOrUserWsTicket gracefully falls back to ticket=null when guest ticket endpoint returns 401", async () => {
  const mockFetch: typeof fetch = async () => {
    return new Response(JSON.stringify({ success: false, error: "Unauthorized" }), {
      status: 401,
    });
  };

  const result = await requestGuestOrUserWsTicket(
    "http://localhost:8080",
    null,
    mockFetch
  );

  assert.equal(result.ticket, null);
  assert.equal(result.isGuest, true);
  assert.equal(result.status, 401);
});

test("uploadOCRDocumentFile uploads CCCD/CMND image in guest mode without JWT token and returns task_id", async () => {
  let capturedAuthHeader: string | undefined;
  let capturedUrl = "";

  const mockFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    const headers = (init?.headers as Record<string, string>) ?? {};
    capturedAuthHeader = headers.Authorization;
    return new Response(
      JSON.stringify({
        success: true,
        data: {
          task_id: "550e8400-e29b-41d4-a716-446655440000",
          status: "QUEUED",
        },
      }),
      { status: 202, headers: { "Content-Type": "application/json" } }
    );
  };

  const dummyFile = new File(["dummy-image-bytes"], "cmnd_front.jpg", {
    type: "image/jpeg",
  });

  const result = await uploadOCRDocumentFile(
    "http://localhost:8080",
    dummyFile,
    null,
    mockFetch
  );

  assert.equal(capturedUrl, "http://localhost:8080/api/v1/cccd/upload");
  assert.equal(capturedAuthHeader, undefined);
  assert.equal(result.task_id, "550e8400-e29b-41d4-a716-446655440000");
  assert.equal(result.status, "QUEUED");
});

test("processOCRWebSocketFrame transitions store through QUEUED -> PROCESSING -> COMPLETED for 9-digit CMND and 12-digit CCCD", () => {
  const store = new OCRScannerStore();
  const completedPayloads: OCRResultData[] = [];

  // 1. Optimistic QUEUED state when guest drops file
  processOCRWebSocketFrame(
    JSON.stringify({
      event: "ocr_progress",
      data: {
        task_id: "task-9-digit",
        status: "QUEUED",
        progress: 15,
      },
    }),
    store,
    "task-9-digit",
    (data) => completedPayloads.push(data)
  );
  assert.equal(store.getSnapshot().status, "QUEUED");
  assert.equal(store.getSnapshot().progress, 15);

  // 2. PROCESSING event
  processOCRWebSocketFrame(
    JSON.stringify({
      event: "ocr_progress",
      data: {
        task_id: "task-9-digit",
        status: "PROCESSING",
        progress: 65,
      },
    }),
    store,
    "task-9-digit",
    (data) => completedPayloads.push(data)
  );
  assert.equal(store.getSnapshot().status, "PROCESSING");
  assert.equal(store.getSnapshot().progress, 65);

  // 3. COMPLETED event with 9-digit CMND
  processOCRWebSocketFrame(
    JSON.stringify({
      event: "ocr_completed",
      data: {
        task_id: "task-9-digit",
        status: "COMPLETED",
        progress: 100,
        data: {
          id_number: "187654321",
          full_name: "PHAN VĂN TIẾN",
          dob: "29/07/2001",
          address: "TP. Vinh, Nghệ An",
        },
      },
    }),
    store,
    "task-9-digit",
    (data) => completedPayloads.push(data)
  );

  assert.equal(store.getSnapshot().status, "COMPLETED");
  assert.equal(store.getSnapshot().progress, 100);
  assert.equal(store.getSnapshot().data?.id_number, "187654321");
  assert.equal(completedPayloads.length, 1);
  assert.equal(completedPayloads[0]?.id_number, "187654321");
  assert.equal(normalizeOCRDateToISO(completedPayloads[0]?.dob ?? ""), "2001-07-29");

  // 4. COMPLETED event with 12-digit CCCD
  processOCRWebSocketFrame(
    JSON.stringify({
      event: "ocr_completed",
      data: {
        task_id: "task-12-digit",
        status: "COMPLETED",
        progress: 100,
        data: {
          id_number: "038099012345",
          full_name: "NGUYỄN VĂN A",
          dob: "15/08/1999",
          address: "Hà Nội",
        },
      },
    }),
    store,
    "task-12-digit",
    (data) => completedPayloads.push(data)
  );

  assert.equal(store.getSnapshot().data?.id_number, "038099012345");
  assert.equal(completedPayloads.length, 2);
});

test("inferGenderFromOCR strictly returns undefined for 9-digit CMND and correctly parses 12-digit CCCD gender", () => {
  // 9-digit CMND physically has NO gender on card -> MUST return undefined
  assert.equal(inferGenderFromOCR(undefined, "188020231"), undefined);
  assert.equal(inferGenderFromOCR(null, "187654321"), undefined);
  assert.equal(inferGenderFromOCR("", "187654321"), undefined);
  assert.equal(inferGenderFromOCR("nam", "187654321"), undefined); // 9-digit safeguard: never infer
  assert.equal(inferGenderFromOCR("nu", "187654321"), undefined);

  // 12-digit CCCD with explicit sex text
  assert.equal(inferGenderFromOCR("Nam", "038090012345"), "male");
  assert.equal(inferGenderFromOCR("NỮ", "038195012345"), "female");
  assert.equal(inferGenderFromOCR("male", "038090012345"), "male");
  assert.equal(inferGenderFromOCR("female", "038195012345"), "female");

  // 12-digit CCCD fallback via 4th digit (0/2/4/6/8 = male, 1/3/5/7/9 = female)
  assert.equal(inferGenderFromOCR(undefined, "038090012345"), "male");
  assert.equal(inferGenderFromOCR(undefined, "038290012345"), "male");
  assert.equal(inferGenderFromOCR(undefined, "038195012345"), "female");
  assert.equal(inferGenderFromOCR(undefined, "038395012345"), "female");
});

test("matchWardByName finds all standard Vinh wards including Phường Hà Huy Tập and Phường Hưng Dũng", () => {
  // Test "P. Hà Huy Tập"
  const haHuyTap = matchWardByName(DEFAULT_VINH_WARDS, "P. Hà Huy Tập");
  assert.ok(haHuyTap, "Phường Hà Huy Tập should be found");
  assert.equal(haHuyTap?.name, "Phường Hà Huy Tập");

  // Test "Phường Hưng Dũng"
  const hungDung = matchWardByName(DEFAULT_VINH_WARDS, "Phường Hưng Dũng");
  assert.ok(hungDung, "Phường Hưng Dũng should be found");
  assert.equal(hungDung?.name, "Phường Hưng Dũng");

  // Test "Quán Bàu" (suffix match)
  const quanBau = matchWardByName(DEFAULT_VINH_WARDS, "Quán Bàu");
  assert.ok(quanBau, "Phường Quán Bàu should be found");
  assert.equal(quanBau?.name, "Phường Quán Bàu");

  // Test fullAddress fallback: "Số 12 Lê Lợi, P. Hà Huy Tập, TP. Vinh, Nghệ An"
  const fromFullAddress = matchWardByName(
    DEFAULT_VINH_WARDS,
    undefined,
    "Số 12 Lê Lợi, P. Hà Huy Tập, TP. Vinh, Nghệ An"
  );
  assert.ok(fromFullAddress, "Should match from full address string");
  assert.equal(fromFullAddress?.name, "Phường Hà Huy Tập");

  // Test mergeStandardWardsFallback adds missing wards if API only returned 8 wards
  const initial8Wards = DEFAULT_VINH_WARDS.slice(0, 8);
  const provinces = [{ id: 6, code: "NA", name: "Nghệ An" }];
  const merged = mergeStandardWardsFallback(initial8Wards, "6", provinces);
  assert.equal(merged.length, 25);
  assert.ok(merged.some((w) => w.name === "Phường Hà Huy Tập"));
  assert.ok(merged.some((w) => w.name === "Phường Hưng Dũng"));
});

test("processOCRWebSocketFrame handles ocr_failed event with standardized error message", () => {
  const store = new OCRScannerStore();
  let failedErrMsg = "";
  let failedTaskId = "";

  const frameHandled = processOCRWebSocketFrame(
    JSON.stringify({
      event: "ocr_failed",
      data: {
        task_id: "task-failed-1",
        status: "FAILED",
        progress: 0,
        error_code: "API_UNAVAILABLE",
        message: "Dịch vụ bận, vui lòng thử lại hoặc nhập thủ công.",
        error: "Google API 503 unavailable",
      },
    }),
    store,
    "task-failed-1",
    undefined,
    (errMsg, taskId) => {
      failedErrMsg = errMsg;
      failedTaskId = taskId;
    }
  );

  assert.equal(frameHandled, true);
  assert.equal(store.getSnapshot().status, "FAILED");
  assert.equal(store.getSnapshot().progress, 0);
  assert.equal(
    store.getSnapshot().error,
    "Dịch vụ bận, vui lòng thử lại hoặc nhập thủ công."
  );
  assert.equal(failedErrMsg, "Dịch vụ bận, vui lòng thử lại hoặc nhập thủ công.");
  assert.equal(failedTaskId, "task-failed-1");
});

test("processOCRWebSocketFrame gracefully falls back to default error message if empty", () => {
  const store = new OCRScannerStore();
  let failedErrMsg = "";

  processOCRWebSocketFrame(
    JSON.stringify({
      event: "ocr_failed",
      data: {
        task_id: "task-failed-empty",
        status: "FAILED",
      },
    }),
    store,
    "task-failed-empty",
    undefined,
    (errMsg) => {
      failedErrMsg = errMsg;
    }
  );

  assert.equal(store.getSnapshot().status, "FAILED");
  assert.equal(
    store.getSnapshot().error,
    "Dịch vụ bận, vui lòng thử lại hoặc nhập thủ công."
  );
  assert.equal(failedErrMsg, "Dịch vụ bận, vui lòng thử lại hoặc nhập thủ công.");
});

test("uploadOCRDocumentFile supports .jpg, uppercase .JPG, and guarantees .jpg filename on Blob", async () => {
  const uploadedFiles: Array<{ name: string; type: string }> = [];

  const mockFetch: typeof fetch = async (_input, init) => {
    const form = init?.body as FormData;
    const entry = form.get("image") ?? form.get("file");
    assert.ok(entry instanceof File);
    uploadedFiles.push({ name: entry.name, type: entry.type });
    return new Response(
      JSON.stringify({
        success: true,
        data: { task_id: `task-${uploadedFiles.length}`, status: "QUEUED" },
      }),
      { status: 202, headers: { "Content-Type": "application/json" } }
    );
  };

  // 1. Uppercase .JPG file
  await uploadOCRDocumentFile(
    "http://localhost:8080",
    new File([new Uint8Array([0xff, 0xd8, 0xff])], "CCCD_MAT_TRUOC.JPG", {
      type: "image/jpeg",
    }),
    "jwt-token",
    mockFetch,
    "front"
  );

  // 2. .jpg file with empty MIME reported by browser/OS
  await uploadOCRDocumentFile(
    "http://localhost:8080",
    new File([new Uint8Array([0xff, 0xd8, 0xff])], "cccd.jpg", { type: "" }),
    "jwt-token",
    mockFetch,
    "front"
  );

  // 3. Raw Blob (e.g. canvas compressed) without filename -> gets upload.jpg
  await uploadOCRDocumentFile(
    "http://localhost:8080",
    new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" }),
    "jwt-token",
    mockFetch,
    "back"
  );

  assert.deepEqual(
    uploadedFiles.map((f) => f.name),
    ["CCCD_MAT_TRUOC.JPG", "cccd.jpg", "upload.jpg"]
  );
});

test("syncOCRJobOnWebSocketOpen (H-06b) immediately queries /cccd/jobs/:id on reconnect and recovers completed result", async () => {
  const store = new OCRScannerStore();
  store.setState({
    task_id: "task-reconnect-1",
    status: "PROCESSING",
    progress: 50,
    data: null,
    error: null,
  });

  let fetchCalls = 0;
  let completedTaskId = "";
  let completedName = "";

  const mockFetch: typeof fetch = async (input) => {
    fetchCalls += 1;
    assert.equal(
      String(input),
      "https://api.example.com/api/v1/cccd/jobs/task-reconnect-1"
    );
    return new Response(
      JSON.stringify({
        success: true,
        data: {
          event: "ocr_completed",
          task_id: "task-reconnect-1",
          status: "COMPLETED",
          data: {
            id_number: "040099000123",
            full_name: "NGUYEN VAN RECONNECT",
            dob: "15/08/1999",
            gender: "Nam",
          },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  // Initial connect (wasReconnect = false) should not fire extra job GET
  const initialOutcome = await syncOCRJobOnWebSocketOpen(false, {
    taskId: "task-reconnect-1",
    apiBaseUrl: "https://api.example.com",
    token: "jwt-token",
    fetchImpl: mockFetch,
    store,
  });
  assert.equal(initialOutcome, "skipped");
  assert.equal(fetchCalls, 0);

  // Reconnect after transient drop (wasReconnect = true) recovers result immediately
  const reconnectOutcome = await syncOCRJobOnWebSocketOpen(true, {
    taskId: "task-reconnect-1",
    apiBaseUrl: "https://api.example.com",
    token: "jwt-token",
    fetchImpl: mockFetch,
    store,
    isTaskActive: (id) => id === "task-reconnect-1",
    onCompleted: (data, taskId) => {
      completedTaskId = taskId;
      completedName = data.full_name;
    },
  });

  assert.equal(reconnectOutcome, "completed");
  assert.equal(fetchCalls, 1);
  assert.equal(completedTaskId, "task-reconnect-1");
  assert.equal(completedName, "NGUYEN VAN RECONNECT");
  assert.equal(store.getSnapshot().status, "COMPLETED");
  assert.equal(store.getSnapshot().progress, 100);
});

test("uploadOCRDocumentFile sends image field without overriding Content-Type and retries via FormData if custom X-* CORS preflight fails", async () => {
  const calls: Array<{ headers: Record<string, string>; form: FormData }> = [];

  const mockFetch: typeof fetch = async (_input, init) => {
    const headers = { ...((init?.headers as Record<string, string>) ?? {}) };
    const form = init?.body as FormData;
    calls.push({ headers, form });

    // Simulate CORS preflight rejection (TypeError: Failed to fetch) when X-Source-Image-Hash is sent
    if (headers["X-Source-Image-Hash"] || headers["X-Force-Rescan"]) {
      throw new TypeError("Failed to fetch");
    }

    return new Response(
      JSON.stringify({
        success: true,
        data: { task_id: "task-cors-fallback-ok", status: "QUEUED" },
      }),
      { status: 202, headers: { "Content-Type": "application/json" } }
    );
  };

  const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "cropped.jpg", {
    type: "image/jpeg",
  });

  const res = await uploadOCRDocumentFile(
    "http://localhost:8080",
    file,
    "jwt-123",
    mockFetch,
    "front",
    { sourceImageHash: "sha256-src:front", forceRescan: true }
  );

  assert.equal(res.task_id, "task-cors-fallback-ok");
  assert.equal(calls.length, 2);

  // Attempt 1 had custom headers + no Content-Type override + FormData `image`
  assert.equal(calls[0].headers["Content-Type"], undefined);
  assert.equal(calls[0].headers["Authorization"], "Bearer jwt-123");
  assert.equal(calls[0].headers["X-Source-Image-Hash"], "sha256-src:front");
  assert.equal(calls[0].headers["X-Force-Rescan"], "true");

  // Attempt 2 stripped custom X-* headers and succeeded via FormData fields
  assert.equal(calls[1].headers["Content-Type"], undefined);
  assert.equal(calls[1].headers["Authorization"], "Bearer jwt-123");
  assert.equal(calls[1].headers["X-Source-Image-Hash"], undefined);
  assert.equal(calls[1].headers["X-Force-Rescan"], undefined);
  assert.ok(calls[1].form.get("image") instanceof File);
  assert.equal(calls[1].form.get("source_image_hash"), "sha256-src:front");
  assert.equal(calls[1].form.get("force_rescan"), "true");
});

test("uploadOCRDocumentFile classifies AbortError and HTTP 413/429/503 accurately instead of generic network loss", async () => {
  const abortController = new AbortController();
  abortController.abort();

  const abortFetch: typeof fetch = async () => {
    const err = new Error("The operation was aborted.");
    err.name = "AbortError";
    throw err;
  };

  const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "cropped.jpg", {
    type: "image/jpeg",
  });

  await assert.rejects(
    () =>
      uploadOCRDocumentFile("http://localhost:8080", file, "jwt", abortFetch, "front", {
        signal: abortController.signal,
      }),
    (err: unknown) => {
      assert.ok(err instanceof OCRUploadAbortedError);
      assert.equal(isOCRUploadAbortedError(err), true);
      return true;
    }
  );

  const busyFetch: typeof fetch = async () =>
    new Response("Gateway Timeout", { status: 504 });

  await assert.rejects(
    () => uploadOCRDocumentFile("http://localhost:8080", file, "jwt", busyFetch, "front"),
    /Máy chủ quét giấy tờ đang bận/
  );
});

test("processOCRWebSocketFrame handles deprecated CMND error_code=24 without hydrating or caching", () => {
  const store = new OCRScannerStore();
  let completedCalled = false;
  let failedArgs: { msg: string; taskId: string; code?: number | null } | null = null;

  const handled = processOCRWebSocketFrame(
    JSON.stringify({
      event: "ocr_failed",
      data: {
        task_id: "task-cmnd-expired-01",
        error_code: 24,
        message: "Giấy tờ này không còn hiệu lực.",
      },
    }),
    store,
    "task-cmnd-expired-01",
    () => {
      completedCalled = true;
    },
    (msg, taskId, code) => {
      failedArgs = { msg, taskId, code };
    }
  );

  assert.equal(handled, true);
  assert.equal(completedCalled, false);
  assert.deepEqual(failedArgs, {
    msg: "Giấy tờ này không còn hiệu lực.",
    taskId: "task-cmnd-expired-01",
    code: 24,
  });

  const snap = store.getSnapshot();
  assert.equal(snap.status, "FAILED");
  assert.equal(snap.data, null);
  assert.equal(snap.error, "Giấy tờ này không còn hiệu lực.");
  assert.equal(snap.error_code, 24);
  assert.equal(getCachedOCRResultByTaskId("task-cmnd-expired-01"), null);
});
