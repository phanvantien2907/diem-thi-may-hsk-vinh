/**
 * Tiện ích suy ra lịch thi & mã đợt thi từ tên đợt thi.
 *
 * Admin thường đặt tên đợt theo ngày thi, ví dụ:
 *   - "Đợt thi HSK ngày 09/01/2027"
 *   - "Đợt thi HSK 09-01-2027"
 *   - "HSK 09/01/27"
 *
 * Quy ước:
 *   - Tên đợt dùng `dd/mm/yyyy` (hoặc `dd-mm-yyyy`).
 *   - Mã đợt tự sinh theo `dd-mm-yyyy`.
 *   - Ngày bắt đầu / kết thúc của đợt lấy đúng ngày trong tên (nếu tên không có ngày thì giữ nguyên).
 */

const DATE_IN_NAME_PATTERNS: readonly RegExp[] = [
  // 09/01/2027, 09-01-2027, 9/1/2027 (cho phép khoảng trắng quanh dấu)
  /(?:^|[^\d])(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})(?:[^\d]|$)/,
  // 09/01/27 (năm 2 chữ số)
  /(?:^|[^\d])(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{2})(?:[^\d]|$)/,
  // 2027-01-09 (ISO)
  /(?:^|[^\d])(\d{4})-(\d{2})-(\d{2})(?:[^\d]|$)/,
];

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function toValidDate(year: number, month: number, day: number): Date | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

/** Chuẩn hóa năm 2 chữ số (27 → 2027) theo ngưỡng 70. */
function expandYear(raw: string): number {
  const year = Number(raw);
  if (raw.length === 4) return year;
  return year >= 70 ? 1900 + year : 2000 + year;
}

/**
 * Lấy ngày thi từ tên đợt thi. Trả về `null` khi tên không chứa ngày hợp lệ.
 * Hỗ trợ `dd/mm/yyyy`, `dd-mm-yyyy`, `dd.mm.yyyy`, năm 2 chữ số và `yyyy-mm-dd`.
 */
export function parsePeriodDateFromName(name: string | null | undefined): Date | null {
  const text = (name ?? "").trim();
  if (!text) return null;

  // ISO trước để tránh nhầm "2027-01-09" thành dd/mm.
  const iso = DATE_IN_NAME_PATTERNS[2].exec(text);
  if (iso) {
    const date = toValidDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (date) return date;
  }

  const full = DATE_IN_NAME_PATTERNS[0].exec(text);
  if (full) {
    const date = toValidDate(expandYear(full[3]), Number(full[2]), Number(full[1]));
    if (date) return date;
  }

  const short = DATE_IN_NAME_PATTERNS[1].exec(text);
  if (short) {
    const date = toValidDate(expandYear(short[3]), Number(short[2]), Number(short[1]));
    if (date) return date;
  }

  return null;
}

/** Mã đợt thi từ ngày: `dd-mm-yyyy`. */
export function formatPeriodCode(date: Date): string {
  return `${pad2(date.getUTCDate())}-${pad2(date.getUTCMonth() + 1)}-${date.getUTCFullYear()}`;
}

/** Giá trị cho `<input type="date">`: `yyyy-mm-dd`. */
export function formatISODate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/**
 * Suy ra mã đợt + ngày bắt đầu/kết thúc từ tên đợt.
 * `null` ở từng trường nghĩa là "không suy ra được, giữ nguyên giá trị hiện tại".
 */
export function derivePeriodScheduleFromName(name: string | null | undefined): {
  code: string | null;
  startDate: string | null;
  endDate: string | null;
} {
  const date = parsePeriodDateFromName(name);
  if (!date) {
    return { code: null, startDate: null, endDate: null };
  }
  return {
    code: formatPeriodCode(date),
    startDate: formatISODate(date),
    endDate: formatISODate(date),
  };
}
