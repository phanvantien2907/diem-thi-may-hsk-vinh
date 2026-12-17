import test from "node:test";
import assert from "node:assert/strict";

import {
  attachCandidateVersion,
  getAdminDocumentReviewActions,
  syncDocumentAfterProfilePatch,
} from "../candidate-review-state.ts";
import { parseOptimisticConflict } from "../optimistic-lock.ts";

test("syncDocumentAfterProfilePatch transitions rejected application immediately to pending and clears rejection_reason", () => {
  const rejectedDoc = {
    id: 49,
    candidate_id: 10,
    verification_status: "rejected" as const,
    rejection_reason: "Ảnh CCCD bị mờ, không đọc được thông tin",
  };

  assert.equal(rejectedDoc.verification_status, "rejected");
  assert.equal(
    rejectedDoc.rejection_reason,
    "Ảnh CCCD bị mờ, không đọc được thông tin"
  );

  // After candidate edits & resubmits profile, badge state transitions immediately to pending
  const transitioned = syncDocumentAfterProfilePatch(rejectedDoc);
  assert.ok(transitioned);
  assert.equal(transitioned.verification_status, "pending");
  assert.equal(transitioned.rejection_reason, null);
  assert.equal(syncDocumentAfterProfilePatch(null), null);
});

test("getAdminDocumentReviewActions exposes no manual reopen action on rejected profiles (waits for candidate resubmit)", () => {
  assert.deepEqual(getAdminDocumentReviewActions("pending"), {
    canApprove: true,
    canReject: true,
    canRevoke: false,
  });
  assert.deepEqual(getAdminDocumentReviewActions("verified"), {
    canApprove: false,
    canReject: false,
    canRevoke: true,
  });
  assert.deepEqual(getAdminDocumentReviewActions("rejected"), {
    canApprove: false,
    canReject: false,
    canRevoke: false,
  });
});

test("attachCandidateVersion propagates version and parseOptimisticConflict handles 409 OPTIMISTIC_LOCK_CONFLICT", () => {
  const patchPayload = attachCandidateVersion(
    { full_name: "NGUYỄN THỊ HUYỀN TRANG" },
    { version: 3 }
  );
  assert.deepEqual(patchPayload, {
    full_name: "NGUYỄN THỊ HUYỀN TRANG",
    version: 3,
  });

  const docResubmitPayload = attachCandidateVersion(
    { doc_type: "cccd", doc_number: "040097001234" },
    4
  );
  assert.deepEqual(docResubmitPayload, {
    doc_type: "cccd",
    doc_number: "040097001234",
    version: 4,
  });

  const conflict = parseOptimisticConflict(409, {
    statusCode: 409,
    code: "OPTIMISTIC_LOCK_CONFLICT",
    msg: "Dữ liệu đã được cập nhật bởi quản trị viên khác. Vui lòng tải lại dữ liệu mới nhất và thử lại.",
  });
  assert.ok(conflict);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.code, "OPTIMISTIC_LOCK_CONFLICT");
});
