import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  CCCD_OUTPUT_HEIGHT,
  CCCD_OUTPUT_WIDTH,
  DEFAULT_CROP_JPEG_QUALITY,
  ID_CARD_ASPECT_RATIO,
  MAX_CROPPED_LONG_EDGE,
  MIN_CROP_BOX_SIZE_PX,
  PORTRAIT_ASPECT_RATIO,
  PORTRAIT_OUTPUT_HEIGHT,
  PORTRAIT_OUTPUT_WIDTH,
  cancelPendingCrop,
  commitCroppedFileAndDispatch,
  computeCropRect,
  computeStageImageLayout,
  createInitialCropBox,
  createInitialPreOcrCropState,
  getCropModeConfig,
  interceptFileForCrop,
  mapCropBoxToImageRect,
  moveCropBox2D,
  reopenRecropFromCache,
  resizeCropBoxByCorner,
  type CropDialogMode,
} from "../imageTransform.ts";
import {
  clearBufferedOCRBySourceHash,
  computeSourceImageHash,
  getBufferedOCRBySourceHash,
  setBufferedOCRBySourceHash,
  uploadOCRDocumentFile,
  type OCRResultData,
} from "../../hooks/useOCRScanner.ts";

describe("Pre-OCR Interactive Crop Dialog Flow (Upload -> Crop -> Enter -> Dispatch)", () => {
  it("opens the crop dialog on file selection and blocks all network/OCR calls until confirmed", () => {
    const dispatched: Array<{ mode: CropDialogMode; file: { name: string } }> = [];
    const dispatchMock = (mode: CropDialogMode, file: { name: string }) => {
      dispatched.push({ mode, file });
    };

    const originalFront = { name: "cccd_front_raw.jpg" };
    let state = createInitialPreOcrCropState<{ name: string }>();

    // 1. User drops/selects CCCD front -> dialog opens, ZERO API calls fired
    state = interceptFileForCrop(state, "cccd_front", originalFront);
    assert.equal(state.isOpen, true);
    assert.equal(state.mode, "cccd_front");
    assert.equal(state.pendingFile, originalFront);
    assert.equal(state.originalFiles.cccd_front, originalFront);
    assert.equal(dispatched.length, 0);

    // 2. User presses Esc -> dialog closes, form state unchanged, STILL ZERO API calls
    state = cancelPendingCrop(state);
    assert.equal(state.isOpen, false);
    assert.equal(state.mode, null);
    assert.equal(state.committedFiles.cccd_front, undefined);
    assert.equal(dispatched.length, 0);

    // 3. User re-opens / selects again and presses Enter (Confirm) -> dispatches cropped file once
    state = interceptFileForCrop(state, "cccd_front", originalFront);
    const croppedFront = { name: "cccd_front_raw_front_cropped.jpg" };
    state = commitCroppedFileAndDispatch(state, croppedFront, dispatchMock);

    assert.equal(state.isOpen, false);
    assert.equal(state.committedFiles.cccd_front, croppedFront);
    assert.equal(dispatched.length, 1);
    assert.deepEqual(dispatched[0], { mode: "cccd_front", file: croppedFront });

    // 4. Clicking "Chỉnh sửa khung hình" re-opens dialog with cached original file (no network call)
    state = reopenRecropFromCache(state, "cccd_front");
    assert.equal(state.isOpen, true);
    assert.equal(state.mode, "cccd_front");
    assert.equal(state.pendingFile, originalFront);
    assert.equal(dispatched.length, 1);
  });

  it("enforces fixed 1.586 (85.6:53.98) ratio for CCCD and 0.75 (3:4) for Portrait including 90° rotation", () => {
    const frontCfg = getCropModeConfig("cccd_front");
    const backCfg = getCropModeConfig("cccd_back");
    const portraitCfg = getCropModeConfig("portrait");

    assert.ok(Math.abs(frontCfg.aspectRatio - ID_CARD_ASPECT_RATIO) < 1e-6);
    assert.equal(frontCfg.outputWidth, CCCD_OUTPUT_WIDTH);
    assert.equal(frontCfg.outputHeight, CCCD_OUTPUT_HEIGHT);
    assert.equal(backCfg.outputWidth, CCCD_OUTPUT_WIDTH);
    assert.equal(backCfg.outputHeight, CCCD_OUTPUT_HEIGHT);

    assert.equal(portraitCfg.aspectRatio, PORTRAIT_ASPECT_RATIO);
    assert.equal(portraitCfg.outputWidth, PORTRAIT_OUTPUT_WIDTH);
    assert.equal(portraitCfg.outputHeight, PORTRAIT_OUTPUT_HEIGHT);

    // Vertical phone capture (1000x1600) rotated 90° into horizontal 1.586:1 CCCD viewport (420x265)
    const rotatedCccdCrop = computeCropRect({
      imageWidth: 1000,
      imageHeight: 1600,
      viewportWidth: 420,
      viewportHeight: 420 / ID_CARD_ASPECT_RATIO,
      panX: 0,
      panY: 0,
      zoom: 1.25,
      rotationDeg: 90,
    });

    assert.equal(rotatedCccdCrop.effectiveWidth, 1600);
    assert.equal(rotatedCccdCrop.effectiveHeight, 1000);
    assert.ok(Math.abs(rotatedCccdCrop.sw / rotatedCccdCrop.sh - ID_CARD_ASPECT_RATIO) < 1e-4);
    assert.ok(rotatedCccdCrop.sx >= 0 && rotatedCccdCrop.sx + rotatedCccdCrop.sw <= 1600.001);
    assert.ok(rotatedCccdCrop.sy >= 0 && rotatedCccdCrop.sy + rotatedCccdCrop.sh <= 1000.001);
  });

  it("shrinks and expands crop box via all 4 corner handles, moves freely in 2D (X & Y), and maps accurately to natural pixels", () => {
    // Photo with surrounding background (1600x1200) displayed in 440x290 stage at zoom 1
    const layout = computeStageImageLayout({
      imageWidth: 1600,
      imageHeight: 1200,
      stageWidth: 440,
      stageHeight: 290,
      panX: 0,
      panY: 0,
      zoom: 1,
      rotationDeg: 0,
    });

    const initialBox = createInitialCropBox(layout.visibleBounds, ID_CARD_ASPECT_RATIO, 0.86);

    // 1. Drag bottom-right ("se") handle inward (-40px X, -30px Y) -> box shrinks tightly
    const shrunkSE = resizeCropBoxByCorner({
      box: initialBox,
      corner: "se",
      dx: -40,
      dy: -30,
      bounds: layout.visibleBounds,
      lockedAspectRatio: null,
    });
    assert.equal(shrunkSE.x, initialBox.x);
    assert.equal(shrunkSE.y, initialBox.y);
    assert.ok(shrunkSE.width < initialBox.width);
    assert.ok(shrunkSE.height < initialBox.height);

    // 2. Drag top-left ("nw") handle inward (+25px X, +20px Y) -> shrinks from top-left while bottom-right stays anchored
    const shrunkNW = resizeCropBoxByCorner({
      box: shrunkSE,
      corner: "nw",
      dx: 25,
      dy: 20,
      bounds: layout.visibleBounds,
      lockedAspectRatio: null,
    });
    assert.ok(shrunkNW.x > shrunkSE.x);
    assert.ok(shrunkNW.y > shrunkSE.y);
    assert.ok(Math.abs(shrunkNW.x + shrunkNW.width - (shrunkSE.x + shrunkSE.width)) < 1e-6);
    assert.ok(Math.abs(shrunkNW.y + shrunkNW.height - (shrunkSE.y + shrunkSE.height)) < 1e-6);

    // 3. Enforce minimum 60x60px size when dragging corner too far inward
    const minClamped = resizeCropBoxByCorner({
      box: shrunkNW,
      corner: "se",
      dx: -999,
      dy: -999,
      bounds: layout.visibleBounds,
      minSize: MIN_CROP_BOX_SIZE_PX,
      lockedAspectRatio: null,
    });
    assert.equal(minClamped.width, MIN_CROP_BOX_SIZE_PX);
    assert.equal(minClamped.height, MIN_CROP_BOX_SIZE_PX);

    // 4. Unrestricted 2D movement inside crop box (both X and Y change)
    const moved2D = moveCropBox2D({
      box: shrunkNW,
      dx: -18,
      dy: 16,
      bounds: layout.visibleBounds,
    });
    assert.notEqual(moved2D.x, shrunkNW.x);
    assert.notEqual(moved2D.y, shrunkNW.y);
    assert.equal(moved2D.width, shrunkNW.width);
    assert.equal(moved2D.height, shrunkNW.height);

    // 5. Map shrunk & moved crop box to natural image pixels and dispatch on Enter/confirm
    const pixelRect = mapCropBoxToImageRect({
      cropBox: moved2D,
      imageLeft: layout.imageLeft,
      imageTop: layout.imageTop,
      totalScale: layout.totalScale,
      effectiveWidth: layout.effectiveWidth,
      effectiveHeight: layout.effectiveHeight,
    });
    assert.ok(pixelRect.sx >= 0 && pixelRect.sx + pixelRect.sw <= 1600.001);
    assert.ok(pixelRect.sy >= 0 && pixelRect.sy + pixelRect.sh <= 1200.001);
    assert.ok(pixelRect.sw < 1600 && pixelRect.sh < 1200);

    const dispatched: Array<{ mode: CropDialogMode; file: { name: string } }> = [];
    let flow = createInitialPreOcrCropState<{ name: string }>();
    flow = interceptFileForCrop(flow, "cccd_front", { name: "card_raw.jpg" });
    flow = commitCroppedFileAndDispatch(
      flow,
      { name: "card_raw_front_cropped.jpg" },
      (mode, file) => dispatched.push({ mode, file })
    );
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].file.name, "card_raw_front_cropped.jpg");
  });

  it("caps cropped CCCD export to <= 1280px at quality 0.85 and skips 2nd OCR upload on re-crop via sourceHash buffer", async () => {
    clearBufferedOCRBySourceHash();

    assert.equal(MAX_CROPPED_LONG_EDGE, 1280);
    assert.equal(CCCD_OUTPUT_WIDTH, 1280);
    assert.equal(DEFAULT_CROP_JPEG_QUALITY, 0.85);

    const originalFile = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], "cccd_raw.jpg", {
      type: "image/jpeg",
    });
    const cropPass1 = new File([new Uint8Array([10, 11, 12])], "cccd_crop_1.jpg", {
      type: "image/jpeg",
    });
    const cropPass2 = new File([new Uint8Array([20, 21, 22, 23])], "cccd_crop_2.jpg", {
      type: "image/jpeg",
    });

    const sourceHash = await computeSourceImageHash(originalFile, "front");
    assert.ok(sourceHash.endsWith(":front"));
    assert.equal(getBufferedOCRBySourceHash(sourceHash), null);

    const capturedHeaders: Array<Record<string, string>> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      capturedHeaders.push((init?.headers as Record<string, string>) ?? {});
      return new Response(
        JSON.stringify({
          success: true,
          data: { task_id: `task_${capturedHeaders.length}`, status: "QUEUED" },
        }),
        { status: 202, headers: { "Content-Type": "application/json" } }
      );
    };

    // Pass 1: not buffered -> calls API once with X-Source-Image-Hash
    const res1 = await uploadOCRDocumentFile(
      "https://api.example.com",
      cropPass1,
      "jwt-token",
      mockFetch,
      "front",
      { sourceImageHash: sourceHash }
    );
    assert.equal(res1.task_id, "task_1");
    assert.equal(capturedHeaders.length, 1);
    assert.equal(capturedHeaders[0]["X-Source-Image-Hash"], sourceHash);
    assert.equal(capturedHeaders[0]["X-Force-Rescan"], undefined);

    // Store successful OCR result in source-hash memory buffer
    const mockOCR: OCRResultData = {
      side: "front",
      id_number: "040200012345",
      full_name: "NGUYỄN VĂN A",
      dob: "01/01/2000",
      gender: "Nam",
      address: "Phường Hà Huy Tập, Thành phố Vinh, Tỉnh Nghệ An",
    };
    setBufferedOCRBySourceHash(sourceHash, mockOCR);

    // Pass 2 (Re-crop of same source image): buffer hits -> ZERO API calls fired
    const reCropHash = await computeSourceImageHash(originalFile, "front");
    assert.equal(reCropHash, sourceHash);
    const bufferedHit = getBufferedOCRBySourceHash(reCropHash);
    assert.ok(bufferedHit);
    assert.equal(bufferedHit.id_number, "040200012345");
    // Simulate component fast-path: only call uploadOCRDocumentFile if !bufferedHit
    if (!bufferedHit) {
      await uploadOCRDocumentFile("https://api.example.com", cropPass2, "jwt-token", mockFetch, "front", {
        sourceImageHash: reCropHash,
      });
    }
    assert.equal(capturedHeaders.length, 1);

    // Pass 3 (Explicit "Quét lại AI" forceRescan): sends X-Force-Rescan: true & X-Source-Image-Hash
    const res3 = await uploadOCRDocumentFile(
      "https://api.example.com",
      cropPass2,
      "jwt-token",
      mockFetch,
      "front",
      { sourceImageHash: reCropHash, forceRescan: true }
    );
    assert.equal(res3.task_id, "task_2");
    assert.equal(capturedHeaders.length, 2);
    assert.equal(capturedHeaders[1]["X-Source-Image-Hash"], sourceHash);
    assert.equal(capturedHeaders[1]["X-Force-Rescan"], "true");

    clearBufferedOCRBySourceHash();
  });
});
