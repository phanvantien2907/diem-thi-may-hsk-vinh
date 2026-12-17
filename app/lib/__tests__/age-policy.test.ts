import test from "node:test";
import assert from "node:assert/strict";

import {
  calculateAgeOnDate,
  checkGuardianAgeFromID,
  extractBirthYearFromCCCD12,
  isUnder14OnDate,
} from "../age-policy.ts";
import {
  candidateDocumentSchema,
  candidateProfileSchema,
} from "../schemas/candidate.ts";

test("calculateAgeOnDate and isUnder14OnDate handle 14th birthday boundary and leap day", () => {
  assert.equal(calculateAgeOnDate("2012-06-15", "2026-06-14"), 13);
  assert.equal(isUnder14OnDate("2012-06-15", "2026-06-14"), true);

  assert.equal(calculateAgeOnDate("2012-06-15", "2026-06-15"), 14);
  assert.equal(isUnder14OnDate("2012-06-15", "2026-06-15"), false);

  assert.equal(calculateAgeOnDate("2012-02-29", "2026-02-28"), 13);
  assert.equal(isUnder14OnDate("2012-02-29", "2026-02-28"), true);

  assert.equal(calculateAgeOnDate("2012-02-29", "2026-03-01"), 14);
  assert.equal(isUnder14OnDate("2012-02-29", "2026-03-01"), false);
});

test("candidateDocumentSchema enforces strict guardian rules for birth_certificate", () => {
  const baseBirthCert = {
    doc_type: "birth_certificate" as const,
    doc_number: "040214009999",
    issue_date: "2014-06-01",
    issue_place: "UBND Phường Trường Thi",
    front_image_url: "https://cdn.example.com/birth.jpg",
    portrait_image_url: "https://cdn.example.com/portrait.jpg",
  };

  // 1. Missing guardian -> MUST fail
  const missingGuardian = candidateDocumentSchema.safeParse(baseBirthCert);
  assert.equal(missingGuardian.success, false);

  // 2. legal_guardian without authorization_doc_url -> MUST fail
  const legalNoAuth = candidateDocumentSchema.safeParse({
    ...baseBirthCert,
    guardian: {
      full_name: "LÊ VĂN GIÁM HỘ",
      relationship: "legal_guardian",
      id_number: "040085001234",
      phone: "0912345678",
      front_image_url: "https://cdn.example.com/g_front.jpg",
      back_image_url: "https://cdn.example.com/g_back.jpg",
    },
  });
  assert.equal(legalNoAuth.success, false);

  // 3. legal_guardian WITH authorization_doc_url -> MUST pass
  const legalWithAuth = candidateDocumentSchema.safeParse({
    ...baseBirthCert,
    guardian: {
      full_name: "LÊ VĂN GIÁM HỘ",
      relationship: "legal_guardian",
      id_number: "040085001234",
      phone: "0912345678",
      front_image_url: "https://cdn.example.com/g_front.jpg",
      back_image_url: "https://cdn.example.com/g_back.jpg",
      authorization_doc_url: "https://cdn.example.com/g_auth.jpg",
    },
  });
  assert.equal(legalWithAuth.success, true);

  // 4. father with full 2-sided CCCD -> MUST pass
  const validFather = candidateDocumentSchema.safeParse({
    ...baseBirthCert,
    guardian: {
      full_name: "NGUYỄN VĂN CHA",
      relationship: "father",
      id_number: "040085001234",
      phone: "0912345678",
      front_image_url: "https://cdn.example.com/g_front.jpg",
      back_image_url: "https://cdn.example.com/g_back.jpg",
    },
  });
  assert.equal(validFather.success, true);

  // 5. 10-digit or 11-digit guardian ID -> MUST fail (strictly 9 or 12 digits only)
  for (const badId of ["1234567890", "12345678901"]) {
    const res = candidateDocumentSchema.safeParse({
      ...baseBirthCert,
      guardian: {
        full_name: "NGUYỄN VĂN CHA",
        relationship: "father",
        id_number: badId,
        phone: "0912345678",
        front_image_url: "https://cdn.example.com/g_front.jpg",
        back_image_url: "https://cdn.example.com/g_back.jpg",
      },
    });
    assert.equal(res.success, false);
  }

  // 6. 12-digit guardian CCCD under 18 years old (born 2010 -> 16 in 2026) -> MUST fail
  const under18Guardian = candidateDocumentSchema.safeParse({
    ...baseBirthCert,
    guardian: {
      full_name: "NGUYỄN VĂN TRẺ",
      relationship: "father",
      id_number: "040210001234",
      phone: "0912345678",
      front_image_url: "https://cdn.example.com/g_front.jpg",
      back_image_url: "https://cdn.example.com/g_back.jpg",
    },
  });
  assert.equal(under18Guardian.success, false);
});

test("extractBirthYearFromCCCD12 and checkGuardianAgeFromID enforce >=18 and borderline manual check", () => {
  assert.equal(extractBirthYearFromCCCD12("040085001234"), 1985);
  assert.equal(extractBirthYearFromCCCD12("040210001234"), 2010);
  assert.equal(extractBirthYearFromCCCD12("187654321"), null);

  assert.equal(checkGuardianAgeFromID("040210001234", "2026-12-15").valid, false);
  assert.deepEqual(checkGuardianAgeFromID("040308001234", "2026-12-15"), {
    valid: true,
    manualCheckRequired: true,
  });
  assert.deepEqual(checkGuardianAgeFromID("040085001234", "2026-12-15"), {
    valid: true,
    manualCheckRequired: false,
  });
  assert.deepEqual(checkGuardianAgeFromID("187654321", "2026-12-15"), {
    valid: false,
    manualCheckRequired: false,
    message: "Giấy tờ này không còn hiệu lực.",
  });
});

test("candidateProfileSchema and candidateDocumentSchema reject deprecated 9-digit CMND and accept 12-digit CCCD", () => {
  const profile9 = candidateProfileSchema.safeParse({
    cccd: "123456789",
    full_name: "NGUYỄN VĂN A",
    dob: "2000-01-01",
    gender: "male",
  });
  assert.equal(profile9.success, false);
  if (!profile9.success) {
    assert.ok(
      profile9.error.issues.some((i) => i.message === "Giấy tờ này không còn hiệu lực.")
    );
  }

  const profile12 = candidateProfileSchema.safeParse({
    cccd: "040200001234",
    full_name: "NGUYỄN VĂN A",
    dob: "2000-01-01",
    gender: "male",
  });
  assert.equal(profile12.success, true);

  const doc9 = candidateDocumentSchema.safeParse({
    doc_type: "cccd",
    doc_number: "123456789",
    issue_date: "2020-05-01",
    issue_place: "CA Nghệ An",
    front_image_url: "https://cdn.example.com/front.jpg",
    portrait_image_url: "https://cdn.example.com/portrait.jpg",
  });
  assert.equal(doc9.success, false);
  if (!doc9.success) {
    assert.ok(
      doc9.error.issues.some((i) => i.message === "Giấy tờ này không còn hiệu lực.")
    );
  }

  const doc12 = candidateDocumentSchema.safeParse({
    doc_type: "cccd",
    doc_number: "040200001234",
    issue_date: "2021-05-01",
    issue_place: "Cục Cảnh sát QLHC về TTXH",
    front_image_url: "https://cdn.example.com/front.jpg",
    portrait_image_url: "https://cdn.example.com/portrait.jpg",
  });
  assert.equal(doc12.success, true);
});
