/**
 * Chuẩn hóa kiểm tra định dạng ảnh (.jpg, .JPG, .jpeg, .png, .webp) và tên tệp tải lên
 * cho toàn bộ các luồng tải ảnh (Quét OCR CCCD/CMND mặt trước/sau, ảnh chân dung 3x4, hồ sơ đính kèm).
 */

export const IMAGE_ACCEPT_JPG_PNG = ".jpg,.jpeg,.png,image/jpeg,image/png";
export const IMAGE_ACCEPT_JPG_PNG_WEBP =
  ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp";

const BASE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/pjpeg",
  "image/png",
]);

const BASE_EXTENSIONS = /\.(jpe?g|png)$/i;
const WEBP_EXTENSION = /\.(jpe?g|png|webp)$/i;

/**
 * Kiểm tra xem tệp ảnh có thuộc định dạng được phép hay không.
 * Hỗ trợ đồng thời kiểm tra `file.type` chuẩn ("image/jpeg", "image/png") VÀ kiểm tra phần mở rộng
 * tên tệp không phân biệt hoa/thường (`.jpg`, `.JPG`, `.jpeg`, `.png`) nhằm tránh từ chối nhầm
 * khi hệ điều hành/trình duyệt trả về MIME rỗng ("") hoặc "application/octet-stream".
 */
export function isAcceptedImageFile(
  file: { name?: string; type?: string },
  allowWebp = false
): boolean {
  const mime = (file.type || "").trim().toLowerCase();
  const name = (file.name || "").trim();
  const extRegex = allowWebp ? WEBP_EXTENSION : BASE_EXTENSIONS;
  const hasValidExt = extRegex.test(name);

  if (BASE_MIME_TYPES.has(mime) || (allowWebp && mime === "image/webp")) {
    // Nếu có tên file và có phần mở rộng rõ ràng nhưng lại là đuôi tệp bị cấm (vd: .pdf, .exe) thì từ chối
    if (name.includes(".") && !hasValidExt) {
      return false;
    }
    return true;
  }

  // Trường hợp trình duyệt/OS báo MIME rỗng hoặc generic binary cho file .jpg/.JPG/.jpeg/.png
  if (mime === "" || mime === "application/octet-stream") {
    return hasValidExt;
  }

  return false;
}

/**
 * Đảm bảo đối tượng File hoặc Blob luôn có tên tệp kèm phần mở rộng hợp lệ (.jpg / .png)
 * khi đóng gói vào FormData gửi lên backend (/api/v1/cccd/upload).
 */
export function ensureImageFilename(file: File | Blob): string {
  const rawName =
    "name" in file && typeof file.name === "string" ? file.name.trim() : "";
  if (rawName && /\.(jpe?g|png|gif)$/i.test(rawName)) {
    return rawName;
  }
  const mime = (file.type || "").trim().toLowerCase();
  const ext = mime === "image/png" ? ".png" : mime === "image/gif" ? ".gif" : ".jpg";
  const baseName = rawName ? rawName.replace(/\.[^/.]+$/, "") : "upload";
  return `${baseName || "upload"}${ext}`;
}
