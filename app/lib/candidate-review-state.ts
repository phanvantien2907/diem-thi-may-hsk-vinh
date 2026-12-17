import { readVersion, withVersion } from "./optimistic-lock.ts";

/**
 * Ma trận hành động xử lý hồ sơ cho Admin theo trạng thái giấy tờ:
 * - `pending`: cho phép Duyệt (`canApprove`) hoặc Từ chối (`canReject`).
 * - `verified`: cho phép Thu hồi phê duyệt (`canRevoke`).
 * - `rejected`: KHÔNG hiển thị nút "Mở lại xét duyệt" trên UI Admin — bắt buộc chờ thí sinh
 *   chỉnh sửa & gửi lại hồ sơ/giấy tờ để hệ thống tự động chuyển `rejected -> pending`.
 */
export function getAdminDocumentReviewActions(verificationStatus?: string | null): {
  canApprove: boolean;
  canReject: boolean;
  canRevoke: boolean;
} {
  return {
    canApprove: verificationStatus === "pending",
    canReject: verificationStatus === "pending",
    canRevoke: verificationStatus === "verified",
  };
}

/**
 * Đồng bộ ngay trạng thái `document` phía client sau khi thí sinh cập nhật thông tin cá nhân (`PATCH /me/candidate-profile`):
 * chuyển từ `rejected` (hoặc `verified`) sang `pending` và xóa `rejection_reason` đang chặn mà không cần F5.
 */
export function syncDocumentAfterProfilePatch<
  T extends {
    verification_status: "pending" | "verified" | "rejected";
    rejection_reason?: string | null;
  },
>(doc: T | null): T | null {
  if (!doc) return null;
  if (doc.verification_status === "pending" && !doc.rejection_reason) {
    return doc;
  }
  return {
    ...doc,
    verification_status: "pending",
    rejection_reason: null,
  };
}

/**
 * Đóng gói payload cập nhật/nộp lại hồ sơ kèm `version` Optimistic Locking.
 */
export function attachCandidateVersion<T extends Record<string, unknown>>(
  payload: T,
  versionSource?: { version?: number | null } | number | null
): T & { version?: number } {
  if (versionSource == null) {
    return { ...payload };
  }
  if (typeof versionSource === "number") {
    return Number.isInteger(versionSource) && versionSource >= 1
      ? { ...payload, version: versionSource }
      : { ...payload };
  }
  return withVersion(payload, readVersion(versionSource));
}
