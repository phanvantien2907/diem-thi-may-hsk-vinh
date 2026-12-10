/**
 * Optimistic Locking (`version`) — helper dùng chung cho các trang Admin.
 *
 * Backend (migration 000027) yêu cầu mọi thao tác cập nhật/chuyển trạng thái một bản ghi
 * phải gửi kèm `version` hiện tại. Khi Admin khác đã cập nhật trước đó, API trả:
 *   HTTP 409 { statusCode: 409, code: "OPTIMISTIC_LOCK_CONFLICT", msg: "..." }
 *
 * Helper này chuẩn hóa việc nhận diện lỗi đó ở cả React Router `action` (server-side)
 * và các lời gọi `fetch` phía client.
 */

export const OPTIMISTIC_LOCK_CONFLICT_CODE = "OPTIMISTIC_LOCK_CONFLICT";

export const OPTIMISTIC_LOCK_CONFLICT_MESSAGE =
  "Dữ liệu đã được cập nhật bởi quản trị viên khác. Vui lòng tải lại dữ liệu mới nhất và thử lại.";

export const INVALID_VERSION_MESSAGE =
  "Trường version là bắt buộc và phải là số nguyên lớn hơn hoặc bằng 1.";

export interface OptimisticConflictInfo {
  /** Luôn true — dùng để phân nhánh UI. */
  conflict: true;
  /** Mã lỗi máy đọc được từ backend. */
  code: string;
  /** Thông điệp tiếng Việt hiển thị cho Admin. */
  message: string;
}

type ErrorEnvelope = {
  code?: unknown;
  msg?: unknown;
  message?: unknown;
  error?: unknown;
  statusCode?: unknown;
};

function readMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const envelope = body as ErrorEnvelope;
  for (const candidate of [envelope.msg, envelope.message, envelope.error]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return null;
}

/** Kiểm tra một response (HTTP status + JSON body) có phải lỗi khóa lạc quan không. */
export function isOptimisticLockConflict(status: number, body: unknown): boolean {
  if (status !== 409) return false;
  if (!body || typeof body !== "object") return false;
  const code = (body as ErrorEnvelope).code;
  return typeof code === "string" && code === OPTIMISTIC_LOCK_CONFLICT_CODE;
}

/**
 * Phân tích response lỗi: trả `OptimisticConflictInfo` khi là xung đột version, ngược lại null.
 * Dùng trong `action` của React Router hoặc sau `fetch` phía client.
 */
export function parseOptimisticConflict(
  status: number,
  body: unknown
): OptimisticConflictInfo | null {
  if (!isOptimisticLockConflict(status, body)) return null;
  return {
    conflict: true,
    code: OPTIMISTIC_LOCK_CONFLICT_CODE,
    message: readMessage(body) ?? OPTIMISTIC_LOCK_CONFLICT_MESSAGE,
  };
}

/** Đọc `version` từ DTO một cách an toàn (mặc định 1 khi thiếu/dữ liệu cũ). */
export function readVersion(value: unknown): number {
  if (!value || typeof value !== "object") return 1;
  const raw = (value as { version?: unknown }).version;
  const parsed = typeof raw === "number" ? raw : Number(raw);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

/** Gắn `version` vào payload gửi lên API (không mutate object gốc). */
export function withVersion<T extends Record<string, unknown>>(
  payload: T,
  version: unknown
): T & { version: number } {
  return { ...payload, version: readVersion({ version }) };
}

/** Chuỗi version để nhét vào `FormData`/`fetcher.submit`. */
export function versionField(version: unknown): string {
  return String(readVersion({ version }));
}
