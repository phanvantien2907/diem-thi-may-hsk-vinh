/**
 * Quy tắc tính tuổi & Người giám hộ theo Điều 19 Luật Căn cước 2023 (hiệu lực 01/07/2024):
 * - Từ đủ 14 tuổi trở lên: Bắt buộc dùng CCCD/CMND hoặc Hộ chiếu.
 * - Dưới 14 tuổi chưa có thẻ CCCD: Được dùng Giấy khai sinh (`birth_certificate`)
 *   kèm bắt buộc thông tin & ảnh 2 mặt CCCD của Người giám hộ.
 */

export const IDENTITY_LAW_AGE_THRESHOLD = 14;

export type GuardianRelationshipValue = "father" | "mother" | "legal_guardian";

export const GUARDIAN_RELATIONSHIP_OPTIONS = [
  { value: "father", label: "Cha ruột" },
  { value: "mother", label: "Mẹ ruột" },
  { value: "legal_guardian", label: "Người giám hộ hợp pháp" },
] as const;

export const GUARDIAN_RELATIONSHIP_LABEL_MAP: Record<string, string> = {
  father: "Cha ruột",
  mother: "Mẹ ruột",
  legal_guardian: "Người giám hộ hợp pháp",
};

function parseISODateParts(isoDate?: string | null): { y: number; m: number; d: number } | null {
  if (!isoDate) return null;
  const trimmed = isoDate.trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

/**
 * Tính tuổi tròn chính xác theo lịch dương tại ngày `refDate` (mặc định là ngày hôm nay).
 * Khớp 1:1 với hàm `CalculateAgeOnDate` của Go Backend.
 */
export function calculateAgeOnDate(
  dobIso?: string | null,
  refDate: Date | string = new Date()
): number | null {
  const dob = parseISODateParts(dobIso);
  if (!dob) return null;

  let ref: { y: number; m: number; d: number };
  if (typeof refDate === "string") {
    const parsed = parseISODateParts(refDate);
    if (!parsed) return null;
    ref = parsed;
  } else {
    ref = {
      y: refDate.getFullYear(),
      m: refDate.getMonth() + 1,
      d: refDate.getDate(),
    };
  }

  let age = ref.y - dob.y;
  if (ref.m < dob.m || (ref.m === dob.m && ref.d < dob.d)) {
    age -= 1;
  }
  return age;
}

/**
 * Trả về true nếu thí sinh sinh ngày `dobIso` chưa đủ 14 tuổi tại ngày `refDate`.
 */
export function isUnder14OnDate(
  dobIso?: string | null,
  refDate: Date | string = new Date()
): boolean {
  const age = calculateAgeOnDate(dobIso, refDate);
  return age !== null && age < IDENTITY_LAW_AGE_THRESHOLD;
}

export const GUARDIAN_MIN_AGE = 18;

/**
 * Giải mã năm sinh 4 chữ số từ số CCCD 12 chữ số Việt Nam:
 * - Chữ số thứ 4 (index 3): mã thế kỷ & giới tính (0/1=1900, 2/3=2000, 4/5=2100, 6/7=2200, 8/9=2300)
 * - Chữ số thứ 5–6 (index 4..5): 2 chữ số cuối của năm sinh (YY)
 */
export function extractBirthYearFromCCCD12(cccd?: string | null): number | null {
  const clean = (cccd ?? "").trim();
  if (!/^\d{12}$/.test(clean)) return null;
  const centuryDigit = Number(clean[3]);
  const yy = Number(clean.slice(4, 6));
  const centuryBase = 1900 + Math.floor(centuryDigit / 2) * 100;
  return centuryBase + yy;
}

/**
 * Kiểm tra điều kiện Người giám hộ đủ 18 tuổi từ số CCCD 12 số hoặc CMND 9 số:
 * - Không phải đúng 9 hoặc 12 chữ số (chặn 10, 11 số) -> invalid
 * - CCCD 12 số có (refYear - birthYear) < 18 -> invalid (chắc chắn chưa đủ 18 tuổi)
 * - CCCD 12 số có (refYear - birthYear) == 18 hoặc CMND 9 số -> valid nhưng cần Admin đối chiếu ngày sinh trên ảnh
 */
export function checkGuardianAgeFromID(
  idNumber?: string | null,
  refDate: Date | string = new Date()
): { valid: boolean; manualCheckRequired: boolean; message?: string } {
  const clean = (idNumber ?? "").trim();
  if (!/^(\d{9}|\d{12})$/.test(clean)) {
    return {
      valid: false,
      manualCheckRequired: false,
      message: "Số CCCD/CMND Người giám hộ phải gồm đúng 9 chữ số hoặc 12 chữ số",
    };
  }
  if (clean.length === 9) {
    return { valid: true, manualCheckRequired: true };
  }
  const birthYear = extractBirthYearFromCCCD12(clean);
  if (birthYear === null) {
    return { valid: true, manualCheckRequired: true };
  }
  const refYear =
    typeof refDate === "string"
      ? Number(refDate.trim().slice(0, 4))
      : refDate.getFullYear();
  const yearDiff = refYear - birthYear;
  if (yearDiff < GUARDIAN_MIN_AGE) {
    return {
      valid: false,
      manualCheckRequired: false,
      message: `Người giám hộ phải từ đủ 18 tuổi trở lên (CCCD 12 số cho thấy năm sinh ${birthYear}, chưa đủ 18 tuổi)`,
    };
  }
  return { valid: true, manualCheckRequired: yearDiff === GUARDIAN_MIN_AGE };
}
