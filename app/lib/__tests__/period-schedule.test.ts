import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  derivePeriodScheduleFromName,
  formatISODate,
  formatPeriodCode,
  parsePeriodDateFromName,
} from "../period-schedule.ts";

describe("parsePeriodDateFromName — lấy ngày thi từ tên đợt", () => {
  it("đọc được dd/mm/yyyy trong câu tiếng Việt", () => {
    const date = parsePeriodDateFromName("Đợt thi HSK ngày 09/01/2027");
    assert.ok(date);
    assert.equal(formatISODate(date), "2027-01-09");
  });

  it("đọc được dd-mm-yyyy và dd.mm.yyyy", () => {
    assert.equal(formatISODate(parsePeriodDateFromName("HSK 09-01-2027")!), "2027-01-09");
    assert.equal(formatISODate(parsePeriodDateFromName("HSK 9.1.2027")!), "2027-01-09");
  });

  it("đọc được năm 2 chữ số", () => {
    assert.equal(formatISODate(parsePeriodDateFromName("HSK 09/01/27")!), "2027-01-09");
    assert.equal(formatISODate(parsePeriodDateFromName("HSK 09/01/99")!), "1999-01-09");
  });

  it("đọc được ISO yyyy-mm-dd", () => {
    assert.equal(formatISODate(parsePeriodDateFromName("HSK-2027-01-09")!), "2027-01-09");
  });

  it("trả null khi tên không có ngày hoặc ngày không hợp lệ", () => {
    assert.equal(parsePeriodDateFromName("Đợt thi HSK tháng 3"), null);
    assert.equal(parsePeriodDateFromName(""), null);
    assert.equal(parsePeriodDateFromName(null), null);
    assert.equal(parsePeriodDateFromName("HSK 31/02/2027"), null);
    assert.equal(parsePeriodDateFromName("HSK 09/13/2027"), null);
  });
});

describe("formatPeriodCode — mã đợt dd-mm-yyyy", () => {
  it("sinh mã đúng định dạng dd-mm-yyyy", () => {
    const date = parsePeriodDateFromName("Đợt thi HSK ngày 09/01/2027")!;
    assert.equal(formatPeriodCode(date), "09-01-2027");
  });

  it("giữ số 0 ở đầu cho ngày/tháng", () => {
    const date = parsePeriodDateFromName("HSK 05/03/2028")!;
    assert.equal(formatPeriodCode(date), "05-03-2028");
    assert.equal(formatISODate(date), "2028-03-05");
  });
});

describe("derivePeriodScheduleFromName — mã + khoảng ngày tự động", () => {
  it("trả đủ mã và ngày bắt đầu/kết thúc theo tên", () => {
    assert.deepEqual(derivePeriodScheduleFromName("Đợt thi HSK ngày 09/01/2027"), {
      code: "09-01-2027",
      startDate: "2027-01-09",
      endDate: "2027-01-09",
    });
  });

  it("trả null khi tên không chứa ngày (giữ nguyên giá trị hiện có)", () => {
    assert.deepEqual(derivePeriodScheduleFromName("Đợt thi HSK tháng 3"), {
      code: null,
      startDate: null,
      endDate: null,
    });
  });
});
