import test from "node:test";
import assert from "node:assert/strict";

import {
  CHINESE_STUDY_DURATION_OPTIONS,
  formatChineseStudyYearsLabel,
  normalizeChineseStudyYearsToOptionValue,
  parseChineseStudyOptionValue,
} from "../constants/chinese-study-duration.ts";

test("CHINESE_STUDY_DURATION_OPTIONS exposes all 9 required Vietnamese milestones in order", () => {
  const labels = CHINESE_STUDY_DURATION_OPTIONS.map((o) => o.label);
  assert.deepEqual(labels, [
    "6 tháng",
    "6-12 tháng",
    "1 năm",
    "2 năm",
    "3 năm",
    "4 năm",
    "5 năm",
    "5-10 năm",
    "trên 10 năm",
  ]);
});

test("all 9 options round-trip 1-1 losslessly between UI value, numeric API payload, and display label", () => {
  for (const opt of CHINESE_STUDY_DURATION_OPTIONS) {
    const numeric = parseChineseStudyOptionValue(opt.value);
    assert.equal(numeric, opt.numericValue);
    assert.equal(normalizeChineseStudyYearsToOptionValue(numeric), opt.value);
    assert.equal(formatChineseStudyYearsLabel(numeric), opt.label);
  }
});

test("legacy numeric values in DB normalize gracefully to the matching duration bucket", () => {
  assert.equal(formatChineseStudyYearsLabel(0), "6 tháng");
  assert.equal(formatChineseStudyYearsLabel(100), "6-12 tháng");
  assert.equal(formatChineseStudyYearsLabel(3), "3 năm");
  assert.equal(formatChineseStudyYearsLabel(7), "5-10 năm");
  assert.equal(formatChineseStudyYearsLabel(10), "5-10 năm");
  assert.equal(formatChineseStudyYearsLabel(15), "trên 10 năm");
  assert.equal(formatChineseStudyYearsLabel(null), null);
  assert.equal(formatChineseStudyYearsLabel(undefined), null);
});
