import * as React from "react";
import { useOutletContext, useSearchParams, useRevalidator } from "react-router";
import type { Route } from "./+types/_app.thong-tin-thi-sinh";
import { getOptionalAuth } from "~/lib/auth.server";
import { API_BASE_URL, PUBLIC_API_BASE_URL } from "~/lib/env.server";

import type {
  CandidateResponseDTO,
  DocumentResponseDTO,
  Province,
  Ward,
  ValidatePortraitResponseDTO,
} from "~/types/candidate";
import {
  candidateProfileSchema,
  type CandidateProfileFormValues,
  type CandidateDocumentFormValues,
} from "~/lib/schemas/candidate";

import { ProfileForm } from "~/components/candidate/ProfileForm";
import { DocumentForm } from "~/components/candidate/DocumentForm";
import { IdUploadDropzone } from "~/components/IdUploadDropzone";
import {
  useOCRScanner,
  normalizeOCRDateToISO,
  inferGenderFromOCR,
  type OCRResultData,
} from "~/hooks/useOCRScanner";
import { toast } from "~/components/ui/toast";
import { clearClientLoggedOut } from "~/components/auth/AuthBackGuard";
import { Skeleton } from "~/components/ui/skeleton";
import { Card, CardHeader, CardContent, CardTitle, CardDescription } from "~/components/ui/card";
import { AlertTriangleIcon } from "lucide-react";
import { parseOptimisticConflict } from "~/lib/optimistic-lock";
import {
  attachCandidateVersion,
  syncDocumentAfterProfilePatch,
} from "~/lib/candidate-review-state";

type ApiErrorPayload = {
  msg?: string;
  error?: string | { message?: string } | null;
};

function getApiErrorMessage(payload: ApiErrorPayload | null): string | null {
  if (payload?.msg) return payload.msg;
  if (typeof payload?.error === "string") return payload.error;
  if (payload?.error?.message) return payload.error.message;
  return null;
}

// ─── SEO Meta ─────────────────────────────────────────────────────────────────
export const meta: Route.MetaFunction = () => [
  { title: "Thông tin thí sinh" },
  {
    name: "description",
    content:
      "Hoàn thiện hồ sơ thí sinh để đăng ký thi HSK máy tính tại Trường Đại học Vinh.",
  },
];

export async function loader({ request }: Route.LoaderArgs) {
  const { user, token } = await getOptionalAuth(request);
  const userCccd = user?.cccd || user?.username || "";

  // 1. Họ và tên từ tài khoản đăng ký/đăng nhập (nếu đã đăng nhập)
  const userFullName =
    (user?.full_name && user.full_name.trim()) ||
    (user?.name && !user.name.startsWith("Thí sinh") && !user.name.startsWith("Khách")
      ? user.name.trim()
      : "");

  // Fetch candidate profile without awaiting it (Streaming) — skip if Guest Mode (!token)
  const profilePromise: Promise<CandidateResponseDTO | null> = token
    ? fetch(`${API_BASE_URL}/api/v1/me/candidate-profile`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (res.ok) return res.json() as Promise<{ data: CandidateResponseDTO }>;
        return null;
      })
      .then((result) => result?.data ?? null)
      .catch((error) => {
        console.error("[CandidateProfile] Error fetching profile:", error);
        return null;
      })
    : Promise.resolve(null);

  // Fetch documents only if profile exists (Chained Promise for Streaming)
  const documentPromise: Promise<DocumentResponseDTO | null> = profilePromise.then(
    (profile) => {
      if (!profile || !token) return null;
      return fetch(`${API_BASE_URL}/api/v1/me/candidate-profile/documents`, {
        headers: { Authorization: `Bearer ${token}` },
      })
        .then((res) => {
          if (res.ok)
            return res.json() as Promise<{
              data: DocumentResponseDTO | DocumentResponseDTO[];
            }>;
          return null;
        })
        .then((result) => {
          if (!result) return null;
          const docData = result.data;
          return Array.isArray(docData) ? docData[0] ?? null : docData ?? null;
        })
        .catch((error) => {
          console.error("[CandidateProfile] Error fetching documents:", error);
          return null;
        });
    }
  );

  // Fetch provinces concurrently
  const provincesPromise = fetch(`${API_BASE_URL}/api/v1/locations/provinces`)
    .then((res) => {
      if (res.ok) return res.json() as Promise<{ data: Province[] }>;
      return null;
    })
    .then((result) => result?.data ?? [])
    .catch((error) => {
      console.error("[CandidateProfile] Error fetching provinces:", error);
      return [];
    });

  // Fetch wards chained from documentPromise
  const wardsPromise = documentPromise.then((document) => {
    if (!document?.province_id) return [];
    return fetch(`${API_BASE_URL}/api/v1/locations/provinces/${document.province_id}/wards`)
      .then((res) => {
        if (res.ok) return res.json() as Promise<{ data: Ward[] }>;
        return null;
      })
      .then((result) => result?.data ?? [])
      .catch((error) => {
        console.error("[CandidateProfile] Error fetching wards:", error);
        return [];
      });
  });

  return {
    profilePromise,
    documentPromise,
    provincesPromise,
    wardsPromise,
    token,
    apiBaseUrl: PUBLIC_API_BASE_URL,
    userCccd,
    userFullName,
  };
}

// ─── Page Component ─────────────────────────────────────────────────────────
export default function CandidateProfilePage({
  loaderData,
}: Route.ComponentProps) {
  const {
    token,
    apiBaseUrl,
    userCccd,
    userFullName,
    profilePromise,
    documentPromise,
    provincesPromise,
    wardsPromise,
  } = loaderData;

  return (
    <div className="flex flex-col gap-6">
      {/* Page heading */}
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Thông tin thí sinh
        </h1>
        <p className="text-sm text-muted-foreground">
          Hoàn thiện hồ sơ cá nhân và giấy tờ tùy thân để đăng ký thi HSK.
        </p>
      </div>

      <React.Suspense fallback={<PageSkeleton />}>
        <CandidateFormsWrapper
          profilePromise={profilePromise}
          documentPromise={documentPromise}
          provincesPromise={provincesPromise}
          wardsPromise={wardsPromise}
          token={token}
          apiBaseUrl={apiBaseUrl}
          userCccd={userCccd}
          userFullName={userFullName}
        />
      </React.Suspense>
    </div>
  );
}

// ─── Client Forms Wrapper (uses React.use to resolve data) ──────────────────
function CandidateFormsWrapper({
  profilePromise,
  documentPromise,
  provincesPromise,
  wardsPromise,
  token,
  apiBaseUrl,
  userCccd,
  userFullName,
}: {
  profilePromise: Promise<CandidateResponseDTO | null>;
  documentPromise: Promise<DocumentResponseDTO | null>;
  provincesPromise: Promise<Province[]>;
  wardsPromise: Promise<Ward[]>;
  token: string | null;
  apiBaseUrl: string;
  userCccd: string;
  userFullName: string;
}) {
  const resolvedProfile = React.use(profilePromise);
  const resolvedDocument = React.use(documentPromise);
  const resolvedProvinces = React.use(provincesPromise);
  const resolvedWards = React.use(wardsPromise);

  const revalidator = useRevalidator();
  const [searchParams] = useSearchParams();

  const [profile, setProfile] = React.useState(resolvedProfile);
  const [document, setDocument] = React.useState(resolvedDocument);
  const latestProfileVersionRef = React.useRef<number | undefined>(
    resolvedProfile?.version
  );

  React.useEffect(() => {
    setProfile(resolvedProfile);
    latestProfileVersionRef.current = resolvedProfile?.version;
  }, [resolvedProfile]);

  React.useEffect(() => {
    setDocument(resolvedDocument);
  }, [resolvedDocument]);

  const updateProfileState = React.useCallback((next: CandidateResponseDTO | null) => {
    latestProfileVersionRef.current = next?.version;
    setProfile(next);
  }, []);
  const [activeToken, setActiveToken] = React.useState<string | null>(token);
  const [scannedCccd, setScannedCccd] = React.useState<string>(userCccd);
  const defaultAccountGender = React.useMemo(
    () => inferGenderFromOCR(undefined, userCccd),
    [userCccd]
  );
  const { isAdminPreview } = useOutletContext<{ isAdminPreview?: boolean }>() || {};

  React.useEffect(() => {
    setActiveToken(token);
  }, [token]);

  // ─── Primary Call-To-Action Guest-First OCR Scanner ─────────────────────────
  const dispatchOCRAutoFill = React.useCallback((ocrData: OCRResultData) => {
    if (ocrData?.id_number) {
      setScannedCccd(ocrData.id_number.trim());
    }
    const rawSex = ocrData?.gender ?? ocrData?.sex;
    const inferredGender = inferGenderFromOCR(
      rawSex,
      ocrData?.id_number
    );
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("hsk:ocr-autofill-profile", {
          detail: {
            side: ocrData?.side ?? "front",
            id_number: ocrData?.id_number ?? null,
            full_name: ocrData?.full_name ?? null,
            dob: normalizeOCRDateToISO(ocrData?.dob),
            gender: inferredGender ?? null,
            ethnicity: ocrData?.ethnicity ?? null,
            religion: ocrData?.religion ?? null,
            nationality: ocrData?.nationality ?? null,
          },
        })
      );
      window.dispatchEvent(
        new CustomEvent("hsk:ocr-autofill-document", {
          detail: ocrData,
        })
      );
    }
  }, []);

  const {
    status: topOcrStatus,
    progress: topOcrProgress,
    error: topOcrError,
    startOptimisticScan: startTopOptimisticScan,
    subscribeTask: subscribeTopTask,
    markFailed: markTopFailed,
  } = useOCRScanner({
    apiBaseUrl,
    token: activeToken,
    onCompleted: (ocrData) => {
      dispatchOCRAutoFill(ocrData);
      toast.add({
        type: "success",
        title: "Đã tự động điền thông tin CMND/CCCD",
        description: "Vui lòng kiểm tra lại các trường thông tin trước khi lưu.",
        timeout: 4000,
      });
    },
    onFailed: (errMsg) => {
      toast.add({
        type: "error",
        title: "Quét tự động CMND/CCCD thất bại",
        description: errMsg,
      });
    },
  });

  const isRejectedFromDoc = document?.verification_status?.toLowerCase() === "rejected";
  const isRejectedFromQuery = searchParams.get("rejected") === "true";
  const isRejected = isRejectedFromDoc || isRejectedFromQuery;
  const rejectionReason =
    document?.rejection_reason ||
    (document as any)?.reject_reason ||
    searchParams.get("reason") ||
    null;

  async function handleProfileSubmit(
    data: CandidateProfileFormValues,
    isNew: boolean
  ) {
    if (isAdminPreview) {
      toast.add({
        type: "warning",
        title: "Chế độ xem trước dành cho Quản trị viên",
        description: "Thao tác lưu hồ sơ bị khóa để bảo vệ dữ liệu thí sinh.",
      });
      return;
    }

    try {
      let currentToken = activeToken;

      // ── Unified Guest-First Submission: Tạo tài khoản + Tạo hồ sơ cùng lúc ──
      if (!currentToken) {
        const cccdToRegister = (data.cccd || scannedCccd || "").trim();
        if (/^\d{9}$/.test(cccdToRegister)) {
          throw new Error("Giấy tờ này không còn hiệu lực.");
        }
        if (!/^\d{12}$/.test(cccdToRegister)) {
          throw new Error(
            "Vui lòng quét thẻ hoặc nhập Số CCCD / Căn cước (12 số) hợp lệ để tạo hồ sơ."
          );
        }
        if (!data.phone || !data.email || !data.password) {
          throw new Error(
            "Vui lòng điền Số điện thoại, Email và Mật khẩu để khởi tạo tài khoản và hồ sơ."
          );
        }

        const regRes = await fetch(`${apiBaseUrl}/api/v1/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cccd: cccdToRegister,
            full_name: data.full_name,
            phone: data.phone,
            email: data.email,
            password: data.password,
          }),
        });

        const regPayload = (await regRes.json().catch(() => null)) as ApiErrorPayload | null;
        if (!regRes.ok) {
          throw new Error(
            getApiErrorMessage(regPayload) ??
            "Không thể đăng ký tài khoản. Vui lòng kiểm tra lại thông tin."
          );
        }

        // Tự động đăng nhập ngay để lấy JWT tạo hồ sơ thí sinh
        const loginRes = await fetch(`${apiBaseUrl}/api/v1/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            identifier: cccdToRegister,
            password: data.password,
          }),
        });
        const loginJson = (await loginRes.json().catch(() => null)) as {
          data?: { access_token?: string };
        } | null;

        if (loginRes.ok && loginJson?.data?.access_token) {
          currentToken = loginJson.data.access_token;
          setActiveToken(currentToken);
          clearClientLoggedOut();
          if (typeof document !== "undefined" && typeof window !== "undefined") {
            window.document.cookie = `session=${currentToken}; Path=/; SameSite=Lax; Max-Age=86400`;
            const guestBasicUser = {
              username: cccdToRegister,
              name: data.full_name,
              full_name: data.full_name,
              email: data.email,
              cccd: cccdToRegister,
              role: "Thí sinh",
              rawRole: "candidate",
            };
            window.document.cookie = `user_info=${encodeURIComponent(JSON.stringify(guestBasicUser))}; Path=/; SameSite=Lax; Max-Age=86400`;
          }
        }
      }

      const method = isNew ? "POST" : "PATCH";
      const url = `${apiBaseUrl}/api/v1/me/candidate-profile`;

      const fields = isNew
        ? {
          full_name: data.full_name,
          full_name_cn: data.full_name_cn,
          dob: data.dob,
          gender: data.gender,
          ethnicity: data.ethnicity,
          religion: data.religion,
          nationality: data.nationality,
          chinese_study_years: data.chinese_study_years,
        }
        : {
          full_name: data.full_name,
          full_name_cn: data.full_name_cn,
          ethnicity: data.ethnicity,
          religion: data.religion,
          nationality: data.nationality,
          chinese_study_years: data.chinese_study_years,
        };
      const body: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(fields)) {
        if (value === "" || value === undefined || (typeof value === "number" && isNaN(value)))
          continue;
        body[key] = value;
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (currentToken) {
        headers["Authorization"] = `Bearer ${currentToken}`;
      }

      const requestBody = !isNew
        ? attachCandidateVersion(
            body,
            latestProfileVersionRef.current ?? profile?.version
          )
        : body;

      const response = await fetch(url, {
        method,
        headers,
        body: JSON.stringify(requestBody),
      });

      const payload = (await response.json().catch(() => null)) as
        | ({ data?: CandidateResponseDTO } & ApiErrorPayload)
        | null;

      if (!response.ok) {
        const conflict = parseOptimisticConflict(response.status, payload);
        if (conflict) {
          if (revalidator.state === "idle") {
            revalidator.revalidate();
          }
          toast.add({
            type: "warning",
            title: "Dữ liệu hồ sơ vừa thay đổi",
            description: conflict.message,
          });
          return;
        }
        throw new Error(
          getApiErrorMessage(payload) ??
          "Không thể lưu thông tin. Vui lòng thử lại."
        );
      }

      if (!payload?.data) {
        throw new Error("API không trả về hồ sơ sau khi lưu.");
      }

      updateProfileState(payload.data);
      if (!isNew) {
        setDocument((prev) => syncDocumentAfterProfilePatch(prev));
      }

      // Xóa cache cá nhân trên Redis để đồng bộ ngay lập tức (Section 3.14 API documentation)
      if (currentToken) {
        fetch(`${apiBaseUrl}/api/v1/me/candidate-profile/clear-cache`, {
          method: "POST",
          headers: { Authorization: `Bearer ${currentToken}` },
        }).catch(() => null);
      }

      if (revalidator.state === "idle") {
        revalidator.revalidate();
      }

      toast.add({
        type: "success",
        title: isNew ? "Tạo hồ sơ thành công!" : "Cập nhật thành công!",
      });
    } catch (error) {
      toast.add({
        type: "error",
        title: "Lưu thông tin thất bại",
        description:
          error instanceof Error
            ? error.message
            : "Không thể lưu thông tin. Vui lòng thử lại.",
      });
    }
  }

  // Giá trị Mục 1 đang nhập (dùng để tự tạo hồ sơ khi thí sinh lưu giấy tờ trước & theo dõi mốc dưới 14 tuổi + giới tính real-time).
  const profileDraftRef = React.useRef<CandidateProfileFormValues | null>(null);
  const [draftDob, setDraftDob] = React.useState<string>(
    resolvedProfile?.dob ? resolvedProfile.dob.slice(0, 10) : ""
  );
  const [draftGender, setDraftGender] = React.useState<string>(
    resolvedProfile?.gender ?? ""
  );
  const handleProfileDraftChange = React.useCallback(
    (values: CandidateProfileFormValues) => {
      profileDraftRef.current = values;
      const nextDob = values.dob ? values.dob.slice(0, 10) : "";
      const nextGender = values.gender ?? "";
      setDraftDob((prev) => (prev === nextDob ? prev : nextDob));
      setDraftGender((prev) => (prev === nextGender ? prev : nextGender));
    },
    []
  );

  /**
   * Tự tạo hồ sơ thí sinh từ dữ liệu đang nhập ở Mục 1.
   * Backend yêu cầu hồ sơ phải tồn tại trước khi lưu giấy tờ đính kèm
   * (POST /me/candidate-profile/documents trả 404 "chưa có hồ sơ thí sinh").
   */
  /**
   * Luồng lưu thống nhất Mục 1 trước khi upload/lưu Mục 2:
   * 1. Validate dữ liệu Mục 1 (Họ tên, Ngày sinh, Giới tính, Số năm học tiếng Trung...).
   * 2. Nếu chưa đăng nhập (Guest): tự động đăng ký + đăng nhập + tạo hồ sơ thí sinh.
   * 3. Nếu đã đăng nhập: tạo mới hoặc cập nhật (PATCH) thông tin cá nhân Mục 1.
   * Trả về JWT token hợp lệ để DocumentForm tải ảnh lên Cloudinary và lưu giấy tờ.
   */
  async function handleEnsureAuthAndProfile(): Promise<string> {
    if (isAdminPreview) {
      throw new Error("Chế độ xem trước dành cho Quản trị viên — thao tác lưu bị khóa.");
    }

    const draft = profileDraftRef.current;
    if (!draft) {
      throw new Error("Vui lòng điền đầy đủ thông tin cá nhân ở Mục 1 trước khi lưu.");
    }

    const parsed = candidateProfileSchema.safeParse(draft);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      throw new Error(
        firstIssue?.message ||
          "Vui lòng kiểm tra lại các trường bắt buộc ở Mục 1 (Thông tin cá nhân)."
      );
    }

    const data = parsed.data;
    let currentToken = activeToken;

    // Guest-First: đăng ký tài khoản + đăng nhập lấy JWT
    if (!currentToken) {
      const cccdToRegister = (data.cccd || scannedCccd || "").trim();
      if (/^\d{9}$/.test(cccdToRegister)) {
        throw new Error("Giấy tờ này không còn hiệu lực.");
      }
      if (!/^\d{12}$/.test(cccdToRegister)) {
        throw new Error(
          "Vui lòng nhập Số định danh cá nhân / CCCD / Căn cước (12 số) hợp lệ ở Mục 1."
        );
      }
      if (!data.phone || !data.email || !data.password) {
        throw new Error(
          "Vui lòng điền Số điện thoại, Email và Mật khẩu ở Mục 1 để khởi tạo tài khoản và hồ sơ."
        );
      }

      const regRes = await fetch(`${apiBaseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cccd: cccdToRegister,
          full_name: data.full_name,
          phone: data.phone,
          email: data.email,
          password: data.password,
        }),
      });
      const regPayload = (await regRes.json().catch(() => null)) as ApiErrorPayload | null;
      if (!regRes.ok) {
        throw new Error(
          getApiErrorMessage(regPayload) ??
            "Không thể đăng ký tài khoản. Vui lòng kiểm tra lại thông tin ở Mục 1."
        );
      }

      const loginRes = await fetch(`${apiBaseUrl}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: cccdToRegister,
          password: data.password,
        }),
      });
      const loginJson = (await loginRes.json().catch(() => null)) as {
        data?: { access_token?: string };
      } | null;

      if (!loginRes.ok || !loginJson?.data?.access_token) {
        throw new Error(
          "Đăng ký tài khoản thành công nhưng không thể tự động đăng nhập. Vui lòng đăng nhập lại."
        );
      }
      currentToken = loginJson.data.access_token;
      setActiveToken(currentToken);
      clearClientLoggedOut();
      if (typeof window !== "undefined") {
        window.document.cookie = `session=${currentToken}; Path=/; SameSite=Lax; Max-Age=86400`;
        const guestBasicUser = {
          username: cccdToRegister,
          name: data.full_name,
          full_name: data.full_name,
          email: data.email,
          cccd: cccdToRegister,
          role: "Thí sinh",
          rawRole: "candidate",
        };
        window.document.cookie = `user_info=${encodeURIComponent(JSON.stringify(guestBasicUser))}; Path=/; SameSite=Lax; Max-Age=86400`;
      }
    }

    const isNewProfile = profile === null;
    const profileBody: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      if (
        key === "cccd" ||
        key === "phone" ||
        key === "email" ||
        key === "password"
      ) {
        continue;
      }
      if (!isNewProfile && (key === "dob" || key === "gender")) {
        continue;
      }
      if (
        value === "" ||
        value === undefined ||
        (typeof value === "number" && Number.isNaN(value))
      ) {
        continue;
      }
      profileBody[key] = value;
    }

    const requestProfileBody = !isNewProfile
      ? attachCandidateVersion(
          profileBody,
          latestProfileVersionRef.current ?? profile?.version
        )
      : profileBody;

    const profRes = await fetch(`${apiBaseUrl}/api/v1/me/candidate-profile`, {
      method: isNewProfile ? "POST" : "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${currentToken}`,
      },
      body: JSON.stringify(requestProfileBody),
    });
    const profPayload = (await profRes.json().catch(() => null)) as
      | ({ data?: CandidateResponseDTO } & ApiErrorPayload)
      | null;

    if (profRes.ok && profPayload?.data) {
      updateProfileState(profPayload.data);
      if (!isNewProfile) {
        setDocument((prev) => syncDocumentAfterProfilePatch(prev));
      }
      return currentToken;
    }

    const profConflict = parseOptimisticConflict(profRes.status, profPayload);
    if (profConflict) {
      if (revalidator.state === "idle") {
        revalidator.revalidate();
      }
      throw new Error(profConflict.message);
    }

    // 409 khi tạo mới (đã tồn tại) hoặc khi PATCH (đã có đăng ký active): giữ nguyên profile hiện tại và tiếp tục lưu giấy tờ
    if (profRes.status === 409) {
      return currentToken;
    }

    throw new Error(
      getApiErrorMessage(profPayload) ??
        "Không thể lưu thông tin cá nhân ở Mục 1. Vui lòng kiểm tra lại."
    );
  }

  async function ensureCandidateProfileExists(tokenToUse: string): Promise<void> {
    const draft = profileDraftRef.current;
    if (!draft || !draft.full_name?.trim() || !draft.dob || !draft.gender) {
      throw new Error(
        "Chưa có hồ sơ thí sinh. Vui lòng hoàn tất Mục 1 (Họ tên, Ngày sinh, Giới tính) trước khi lưu."
      );
    }
    const res = await fetch(`${apiBaseUrl}/api/v1/me/candidate-profile`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokenToUse}`,
      },
      body: JSON.stringify({
        full_name: draft.full_name.trim(),
        ...(draft.full_name_cn ? { full_name_cn: draft.full_name_cn } : {}),
        dob: draft.dob,
        gender: draft.gender,
        ...(draft.ethnicity ? { ethnicity: draft.ethnicity } : {}),
        ...(draft.religion ? { religion: draft.religion } : {}),
        ...(draft.nationality ? { nationality: draft.nationality } : {}),
        ...(draft.chinese_study_years != null &&
        !Number.isNaN(draft.chinese_study_years)
          ? { chinese_study_years: draft.chinese_study_years }
          : {}),
      }),
    });
    const payload = (await res.json().catch(() => null)) as
      | ({ data?: CandidateResponseDTO } & ApiErrorPayload)
      | null;
    if (res.status === 409) return;
    if (!res.ok || !payload?.data) {
      throw new Error(
        getApiErrorMessage(payload) ??
          "Không thể tạo hồ sơ thí sinh. Vui lòng kiểm tra lại Mục 1."
      );
    }
    updateProfileState(payload.data);
  }

  async function handleDocumentSubmit(
    data: CandidateDocumentFormValues,
    overrideToken?: string
  ) {
    if (isAdminPreview) {
      toast.add({
        type: "warning",
        title: "Chế độ xem trước dành cho Quản trị viên",
        description: "Thao tác tải lên/lưu giấy tờ bị khóa ở chế độ xem trước.",
      });
      return;
    }
    const effectiveToken = overrideToken || activeToken;
    if (!effectiveToken) {
      toast.add({
        type: "warning",
        title: "Thiếu thông tin tài khoản ở Mục 1",
        description:
          "Vui lòng điền đầy đủ thông tin cá nhân & tài khoản ở Mục 1 rồi bấm Lưu hồ sơ & giấy tờ.",
      });
      return;
    }

    const url = `${apiBaseUrl}/api/v1/me/candidate-profile/documents`;

    const body: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      if (key === "guardian") continue;
      if (
        value === "" ||
        value === undefined ||
        (typeof value === "number" && isNaN(value))
      )
        continue;
      body[key] = value;
    }
    if (data.doc_type === "birth_certificate" && data.guardian) {
      const cleanedGuardian: Record<string, unknown> = {};
      for (const [gKey, gVal] of Object.entries(data.guardian)) {
        if (gVal === "" || gVal === undefined) continue;
        cleanedGuardian[gKey] = gVal;
      }
      if (Object.keys(cleanedGuardian).length > 0) {
        body.guardian = cleanedGuardian;
      }
    }

    const wasPreviouslyRejected = document?.verification_status === "rejected";

    const postDocuments = async () => {
      const versionedBody = attachCandidateVersion(
        body,
        latestProfileVersionRef.current ?? profile?.version
      );
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${effectiveToken}`,
        },
        body: JSON.stringify(versionedBody),
      });
      const json = (await res.json().catch(() => null)) as
        | ({ data?: DocumentResponseDTO } & ApiErrorPayload)
        | null;
      return { res, json };
    };

    try {
      let { res: response, json: payload } = await postDocuments();

      // Thí sinh đã có JWT nhưng chưa tạo hồ sơ: tự tạo hồ sơ từ dữ liệu Mục 1 rồi gửi lại giấy tờ đúng 1 lần.
      if (!response.ok && !profile) {
        const firstError = getApiErrorMessage(payload) ?? "";
        if (/chưa có hồ sơ thí sinh/i.test(firstError)) {
          await ensureCandidateProfileExists(effectiveToken);
          ({ res: response, json: payload } = await postDocuments());
        }
      }

      if (!response.ok) {
        const conflict = parseOptimisticConflict(response.status, payload);
        if (conflict) {
          if (revalidator.state === "idle") {
            revalidator.revalidate();
          }
          toast.add({
            type: "warning",
            title: "Dữ liệu hồ sơ vừa thay đổi",
            description: conflict.message,
          });
          return;
        }
        const errorMsg =
          getApiErrorMessage(payload) ??
          "Không thể lưu giấy tờ. Vui lòng kiểm tra lại thông tin.";
        throw new Error(errorMsg);
      }

      if (!payload?.data) {
        throw new Error("API không trả về dữ liệu giấy tờ sau khi lưu.");
      }

      if (typeof latestProfileVersionRef.current === "number") {
        latestProfileVersionRef.current += 1;
      }
      setDocument(payload.data);

      // Xóa cache cá nhân trên Redis để đồng bộ ngay lập tức (Section 3.14 API documentation)
      fetch(`${apiBaseUrl}/api/v1/me/candidate-profile/clear-cache`, {
        method: "POST",
        headers: { Authorization: `Bearer ${effectiveToken}` },
      }).catch(() => null);

      if (revalidator.state === "idle") {
        revalidator.revalidate();
      }

      // Hiển thị toast theo trạng thái verification từ backend
      const verificationStatus = payload.data.verification_status;
      const rejectionReason = payload.data.rejection_reason;

      if (verificationStatus === "rejected") {
        toast.add({
          type: "error",
          title: "Ảnh chân dung không hợp lệ",
          description:
            rejectionReason ||
            "Ảnh không đáp ứng yêu cầu. Vui lòng tải lại ảnh khác.",
        });
      } else if (wasPreviouslyRejected && verificationStatus === "pending") {
        toast.add({
          type: "success",
          title: "Đã gửi lại hồ sơ chờ xét duyệt!",
          description:
            "Hồ sơ đã chuyển từ trạng thái Từ chối sang Chờ duyệt để quản trị viên thẩm định lại.",
        });
      } else {
        toast.add({
          type: "success",
          title: "Lưu hồ sơ & giấy tờ thành công!",
          description:
            "Thông tin cá nhân, giấy tờ tùy thân và ảnh chân dung của bạn đã được lưu.",
        });
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Không thể lưu giấy tờ. Vui lòng thử lại.";

      // Chỉ coi là lỗi ảnh chân dung khi thông điệp thực sự nói về ảnh/khuôn mặt.
      const lowered = message.toLowerCase();
      const isPortraitError =
        lowered.includes("ảnh chân dung") ||
        lowered.includes("khuôn mặt") ||
        lowered.includes("đeo kính") ||
        lowered.includes("nền ảnh") ||
        lowered.includes("góc chụp") ||
        lowered.includes("cháy sáng") ||
        lowered.includes("bị mờ");

      toast.add({
        type: "error",
        title: isPortraitError
          ? "Ảnh chân dung không hợp lệ"
          : "Lưu giấy tờ thất bại",
        description: message,
      });

      // Bắn lỗi ra để component form nắm được và kích hoạt thông báo lỗi cục bộ
      throw error;
    }
  }

  // Pre-validation API: kiểm tra tính hợp lệ của ảnh chân dung qua AI Vision
  async function handleValidatePortrait(
    portraitUrl: string
  ): Promise<ValidatePortraitResponseDTO> {
    const url = `${apiBaseUrl}/api/v1/me/candidate-profile/validate-portrait`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (activeToken) {
      headers.Authorization = `Bearer ${activeToken}`;
    }
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ portrait_image_url: portraitUrl }),
    });

    const payload = (await response.json().catch(() => null)) as {
      success?: boolean;
      data?: ValidatePortraitResponseDTO;
      msg?: string;
      error?: string;
    } | null;

    if (!response.ok || !payload?.data) {
      const errorMsg =
        payload?.msg ||
        (typeof payload?.error === "string" ? payload.error : null) ||
        "Không thể kiểm tra ảnh chân dung qua hệ thống AI. Vui lòng thử lại.";
      throw new Error(errorMsg);
    }

    return payload.data;
  }

  // Nghiệp vụ mới: đăng ký trước — rà soát sau.
  const documentStatus = document?.verification_status?.toLowerCase() ?? null;
  const autoMatchState: "missing" | "verified" | "pending" | "supplement" = !document
    ? "missing"
    : documentStatus === "verified"
      ? "verified"
      : documentStatus === "rejected"
        ? "supplement"
        : "pending";

  return (
    <>
      {/* ── Trạng thái khớp hồ sơ tự động (đăng ký trước, Admin rà soát sau) ── */}
      <div className="rounded-xl border bg-card/60 p-4 sm:p-5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-sm text-foreground">Khớp hồ sơ tự động</span>
          <span
            className={
              autoMatchState === "verified"
                ? "rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold px-2 py-0.5 uppercase tracking-wide"
                : autoMatchState === "supplement"
                  ? "rounded-full bg-destructive/15 text-destructive text-[10px] font-bold px-2 py-0.5 uppercase tracking-wide"
                  : "rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold px-2 py-0.5 uppercase tracking-wide"
            }
          >
            {autoMatchState === "verified"
              ? "Đã khớp"
              : autoMatchState === "supplement"
                ? "Cần bổ sung"
                : autoMatchState === "pending"
                  ? "Đang rà soát"
                  : "Chưa nộp giấy tờ"}
          </span>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">
          {autoMatchState === "verified"
            ? "Thông tin cá nhân, ảnh CCCD và ảnh chân dung đã khớp tự động. Bạn có thể đăng ký thi ngay."
            : autoMatchState === "supplement"
              ? "Hồ sơ cần bổ sung giấy tờ. Bạn vẫn có thể đăng ký thi; vui lòng cập nhật ảnh bên dưới để hoàn tất rà soát."
              : autoMatchState === "pending"
                ? "Hồ sơ đã được nộp và đang rà soát. Bạn có thể đăng ký thi ngay; Quản trị viên sẽ rà lại thông tin, ảnh CCCD và khuôn mặt sau."
                : "Bạn cần nộp ảnh CCCD (mặt trước/sau) và ảnh chân dung 3×4 ở mục 2 bên dưới để hoàn tất khớp hồ sơ tự động."}
        </p>
      </div>

      {/* ── Banner cảnh báo hồ sơ bị từ chối ── */}
      {isRejected && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 sm:p-5 text-destructive flex items-start gap-3.5 shadow-xs">
          <AlertTriangleIcon className="size-5 shrink-0 mt-0.5 text-destructive" />
          <div className="space-y-1.5 flex-1 text-left">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-sm">Hồ sơ cần bổ sung giấy tờ</span>
              <span className="rounded-full bg-destructive/20 text-destructive text-[10px] font-bold px-2 py-0.5 uppercase tracking-wide">
                Đăng ký thi không bị khóa
              </span>
            </div>
            <p className="text-xs text-foreground/90 font-medium leading-relaxed">
              Yêu cầu từ Ban kiểm định: &ldquo;{rejectionReason || "Ảnh chân dung hoặc giấy tờ tùy thân chưa đạt tiêu chuẩn kiểm duyệt."}&rdquo;
            </p>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Bạn vẫn có thể chọn ca thi và nộp lệ phí như bình thường. Vui lòng bổ sung ảnh CCCD/Hộ chiếu hoặc ảnh chân dung đạt chuẩn bên dưới rồi bấm &ldquo;Lưu giấy tờ&rdquo; để hoàn tất rà soát.
            </p>
          </div>
        </div>
      )}

      <ProfileForm
        profile={profile}
        defaultCccd={scannedCccd}
        defaultFullName={userFullName}
        defaultGender={defaultAccountGender}
        isGuest={!activeToken}
        onSubmit={handleProfileSubmit}
        onDraftChange={handleProfileDraftChange}
        disabled={isAdminPreview}
      />
      <DocumentForm
        document={document}
        provinces={resolvedProvinces}
        initialWards={resolvedWards}
        token={activeToken ?? ""}
        apiBaseUrl={apiBaseUrl}
        onEnsureAuthAndProfile={handleEnsureAuthAndProfile}
        onSubmit={handleDocumentSubmit}
        onValidatePortrait={handleValidatePortrait}
        onOCRDataExtracted={dispatchOCRAutoFill}
        disabled={Boolean(isAdminPreview)}
        userCccd={scannedCccd}
        candidateDob={draftDob || profile?.dob || ""}
        candidateGender={draftGender || profile?.gender || ""}
      />
    </>
  );
}

// ─── Skeleton Loading State ───────────────────────────────────────────────────
function PageSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-72 mt-1.5" />
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-9 w-full" />
              </div>
            ))}
          </div>
          <div className="mt-6 flex justify-end">
            <Skeleton className="h-10 w-32 rounded-full" />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-72 mt-1.5" />
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-9 w-full" />
              </div>
            ))}
          </div>
          <div className="mt-6">
            <Skeleton className="h-4 w-40 mb-3" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-48 w-full rounded-md" />
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
