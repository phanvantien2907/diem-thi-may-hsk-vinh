import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  INVALID_VERSION_MESSAGE,
  OPTIMISTIC_LOCK_CONFLICT_CODE,
  OPTIMISTIC_LOCK_CONFLICT_MESSAGE,
  isOptimisticLockConflict,
  parseOptimisticConflict,
  readVersion,
  versionField,
  withVersion,
} from "../optimistic-lock.ts";

describe("optimistic-lock — nhận diện 409 OPTIMISTIC_LOCK_CONFLICT", () => {
  it("trả conflict khi đúng status 409 + code chuẩn", () => {
    const body = {
      statusCode: 409,
      code: OPTIMISTIC_LOCK_CONFLICT_CODE,
      msg: "Dữ liệu đã được cập nhật bởi quản trị viên khác.",
    };
    assert.equal(isOptimisticLockConflict(409, body), true);
    const parsed = parseOptimisticConflict(409, body);
    assert.ok(parsed);
    assert.equal(parsed?.code, OPTIMISTIC_LOCK_CONFLICT_CODE);
    assert.equal(parsed?.message, "Dữ liệu đã được cập nhật bởi quản trị viên khác.");
    assert.equal(parsed?.conflict, true);
  });

  it("giữ thông điệp chuẩn khi backend không gửi msg", () => {
    const parsed = parseOptimisticConflict(409, { code: OPTIMISTIC_LOCK_CONFLICT_CODE });
    assert.equal(parsed?.message, OPTIMISTIC_LOCK_CONFLICT_MESSAGE);
  });

  it("bỏ qua 409 nghiệp vụ khác (INVALID_STATE_TRANSITION)", () => {
    assert.equal(
      isOptimisticLockConflict(409, { code: "INVALID_STATE_TRANSITION", msg: "x" }),
      false
    );
    assert.equal(parseOptimisticConflict(409, { code: "INVALID_STATE_TRANSITION" }), null);
  });

  it("bỏ qua status khác 409 dù có code", () => {
    assert.equal(isOptimisticLockConflict(400, { code: OPTIMISTIC_LOCK_CONFLICT_CODE }), false);
    assert.equal(isOptimisticLockConflict(409, null), false);
  });
});

describe("optimistic-lock — chuẩn hóa version", () => {
  it("readVersion đọc số hợp lệ, mặc định 1 khi thiếu/sai", () => {
    assert.equal(readVersion({ version: 3 }), 3);
    assert.equal(readVersion({ version: "4" }), 4);
    assert.equal(readVersion({}), 1);
    assert.equal(readVersion(null), 1);
    assert.equal(readVersion({ version: 0 }), 1);
    assert.equal(readVersion({ version: -2 }), 1);
    assert.equal(readVersion({ version: 2.5 }), 1);
  });

  it("withVersion không mutate payload gốc", () => {
    const payload = { reason: "lý do" };
    const next = withVersion(payload, 5);
    assert.equal(next.version, 5);
    assert.equal(next.reason, "lý do");
    assert.equal("version" in payload, false);
  });

  it("versionField trả chuỗi cho FormData/fetcher.submit", () => {
    assert.equal(versionField(7), "7");
    assert.equal(versionField(undefined), "1");
  });

  it("INVALID_VERSION_MESSAGE khớp thông điệp backend", () => {
    assert.match(INVALID_VERSION_MESSAGE, /version là bắt buộc/i);
  });
});
