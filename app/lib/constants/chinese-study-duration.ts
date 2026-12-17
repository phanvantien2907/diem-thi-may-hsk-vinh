/**
 * Danh sách 9 mốc kinh nghiệm học tiếng Trung chuẩn cho dropdown Frontend
 * kèm ánh xạ 1-1 hai chiều sang kiểu số nguyên `SMALLINT >= 0` (`chinese_study_years`)
 * của Backend mà không làm thay đổi DB/API contract.
 */

export interface ChineseStudyDurationOption {
  readonly value: string;
  readonly label: string;
  readonly numericValue: number;
}

export const CHINESE_STUDY_DURATION_OPTIONS: ReadonlyArray<ChineseStudyDurationOption> = [
  { value: "0", label: "6 tháng", numericValue: 0 },
  { value: "100", label: "6-12 tháng", numericValue: 100 },
  { value: "1", label: "1 năm", numericValue: 1 },
  { value: "2", label: "2 năm", numericValue: 2 },
  { value: "3", label: "3 năm", numericValue: 3 },
  { value: "4", label: "4 năm", numericValue: 4 },
  { value: "5", label: "5 năm", numericValue: 5 },
  { value: "6", label: "5-10 năm", numericValue: 6 },
  { value: "11", label: "trên 10 năm", numericValue: 11 },
] as const;

export const CHINESE_STUDY_DURATION_LABEL_MAP: Record<string, string> =
  Object.fromEntries(
    CHINESE_STUDY_DURATION_OPTIONS.map((opt) => [opt.value, opt.label])
  );

/**
 * Chuẩn hóa số nguyên `chinese_study_years` từ API/DB sang `value` của dropdown.
 * Tương thích ngược 100% với dữ liệu số năm cũ trong DB (0, 1..5, 6..10, >= 11).
 */
export function normalizeChineseStudyYearsToOptionValue(
  years?: number | null
): string {
  if (years === null || years === undefined || Number.isNaN(years)) {
    return "";
  }
  const n = Math.trunc(years);
  if (n < 0) return "";
  if (n === 0) return "0";
  if (n === 100) return "100";
  if (n >= 1 && n <= 5) return String(n);
  if (n >= 6 && n <= 10) return "6";
  return "11";
}

/**
 * Chuyển `value` từ dropdown thành số nguyên hợp lệ để gửi lên API Backend.
 */
export function parseChineseStudyOptionValue(
  value?: string | null
): number | undefined {
  if (!value || !value.trim()) return undefined;
  const matched = CHINESE_STUDY_DURATION_OPTIONS.find(
    (opt) => opt.value === value.trim()
  );
  if (matched) return matched.numericValue;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

/**
 * Định dạng nhãn hiển thị tiếng Việt cho `chinese_study_years` (dùng trên Form & Admin).
 */
export function formatChineseStudyYearsLabel(
  years?: number | null
): string | null {
  const optionVal = normalizeChineseStudyYearsToOptionValue(years);
  if (!optionVal) return null;
  return CHINESE_STUDY_DURATION_LABEL_MAP[optionVal] ?? null;
}
