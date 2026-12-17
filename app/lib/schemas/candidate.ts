/**
 * Zod validation schemas cho Candidate forms
 * Validation rules lấy chính xác từ API Documentation:
 * - Section 3.1: Tạo hồ sơ thí sinh — field constraints
 * - Section 3.4: Upload giấy tờ tùy thân — field constraints
 *
 * Zod v4 API: dùng `error` thay vì `errorMap` / `invalid_type_error`
 */
import { z } from "zod";
import { checkGuardianAgeFromID, MSG_DOCUMENT_EXPIRED } from "../age-policy.ts";

// ─── Profile Schema (POST /api/v1/me/candidate-profile & Unified Guest Registration) ─
export const candidateProfileSchema = z.object({
  cccd: z
    .string()
    .trim()
    .refine((v) => !v || !/^\d{9}$/.test(v), MSG_DOCUMENT_EXPIRED)
    .refine(
      (v) => !v || /^\d{12}$/.test(v),
      "Số CCCD / Căn cước phải gồm đúng 12 chữ số"
    )
    .optional()
    .or(z.literal("")),
  phone: z
    .string()
    .trim()
    .max(20, "Số điện thoại không được vượt quá 20 ký tự")
    .optional()
    .or(z.literal("")),
  email: z
    .string()
    .trim()
    .email("Địa chỉ email không hợp lệ")
    .max(150, "Email không được vượt quá 150 ký tự")
    .optional()
    .or(z.literal("")),
  password: z
    .string()
    .max(72, "Mật khẩu không được vượt quá 72 ký tự")
    .optional()
    .or(z.literal("")),
  full_name: z
    .string()
    .min(1, "Vui lòng nhập họ và tên")
    .max(150, "Họ và tên không được vượt quá 150 ký tự"),
  full_name_cn: z
    .string()
    .max(150, "Họ tên tiếng Trung không được vượt quá 150 ký tự")
    .optional()
    .or(z.literal("")),
  dob: z
    .string()
    .min(1, "Vui lòng chọn ngày sinh")
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày sinh phải có định dạng YYYY-MM-DD"),
  gender: z.enum(["male", "female", "other"], {
    error: "Vui lòng chọn giới tính",
  }),
  ethnicity: z
    .string()
    .max(50, "Dân tộc không được vượt quá 50 ký tự")
    .optional()
    .or(z.literal("")),
  religion: z
    .string()
    .max(50, "Tôn giáo không được vượt quá 50 ký tự")
    .optional()
    .or(z.literal("")),
  nationality: z
    .string()
    .max(50, "Quốc tịch không được vượt quá 50 ký tự")
    .optional()
    .or(z.literal("")),
  chinese_study_years: z
    .number({ error: "Vui lòng nhập số" })
    .int("Phải là số nguyên")
    .min(0, "Số năm không được âm")
    .optional()
    .or(z.nan()),
});

export type CandidateProfileFormValues = z.infer<typeof candidateProfileSchema>;

// ─── Guardian Schema (Bắt buộc khi doc_type = 'birth_certificate') ────────────
export const guardianSchema = z.object({
  full_name: z.string().trim().max(150, "Họ tên người giám hộ không quá 150 ký tự").optional().or(z.literal("")),
  relationship: z.enum(["father", "mother", "legal_guardian"]).optional(),
  id_number: z.string().trim().max(20, "Số CCCD / Căn cước không quá 20 ký tự").optional().or(z.literal("")),
  phone: z.string().trim().max(20, "Số điện thoại không quá 20 ký tự").optional().or(z.literal("")),
  email: z.string().trim().email("Email người giám hộ không hợp lệ").max(150).optional().or(z.literal("")),
  front_image_url: z.string().optional().or(z.literal("")),
  back_image_url: z.string().optional().or(z.literal("")),
  authorization_doc_url: z.string().optional().or(z.literal("")),
  version: z.number().int().min(1).optional(),
});

// ─── Document Schema (POST /api/v1/me/candidate-profile/documents) ────────────
export const candidateDocumentSchema = z
  .object({
    doc_type: z.enum(["cccd", "passport", "birth_certificate"], {
      error: "Vui lòng chọn loại giấy tờ",
    }),
    doc_number: z
      .string()
      .trim()
      .min(1, "Vui lòng nhập số giấy tờ")
      .max(30, "Số giấy tờ không được vượt quá 30 ký tự"),
    issue_date: z
      .string()
      .min(1, "Vui lòng nhập ngày cấp")
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày cấp phải có định dạng YYYY-MM-DD"),
    issue_place: z
      .string()
      .min(1, "Vui lòng nhập nơi cấp")
      .max(150, "Nơi cấp không được vượt quá 150 ký tự"),
    front_image_url: z
      .string()
      .url("URL ảnh mặt trước không hợp lệ")
      .min(1, "Vui lòng upload ảnh mặt trước"),
    back_image_url: z
      .string()
      .url("URL ảnh mặt sau không hợp lệ")
      .optional()
      .or(z.literal("")),
    portrait_image_url: z
      .string()
      .url("URL ảnh chân dung không hợp lệ")
      .min(1, "Vui lòng upload ảnh chân dung"),
    ward_id: z
      .number()
      .int()
      .min(1, "Vui lòng chọn xã/phường")
      .optional()
      .or(z.nan()),
    address_detail: z
      .string()
      .max(255, "Địa chỉ không được vượt quá 255 ký tự")
      .optional()
      .or(z.literal("")),
    guardian: guardianSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.doc_type === "cccd") {
      if (/^\d{9}$/.test(val.doc_number)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["doc_number"],
          message: MSG_DOCUMENT_EXPIRED,
        });
      } else if (!/^\d{12}$/.test(val.doc_number)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["doc_number"],
          message: "Số CCCD / Căn cước phải gồm đúng 12 chữ số",
        });
      }
    }
    if (val.doc_type === "birth_certificate") {
      if (!/^\d{12}$/.test(val.doc_number)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["doc_number"],
          message:
            "Số định danh cá nhân trên Giấy khai sinh phải gồm đúng 12 chữ số",
        });
      }
      const g = val.guardian;
      if (!g?.full_name?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardian", "full_name"],
          message: "Vui lòng nhập họ và tên Người giám hộ",
        });
      }
      if (!g?.relationship) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardian", "relationship"],
          message: "Vui lòng chọn quan hệ với thí sinh",
        });
      }
      const guardianAgeCheck = checkGuardianAgeFromID(g?.id_number);
      if (!guardianAgeCheck.valid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardian", "id_number"],
          message:
            guardianAgeCheck.message ??
            "Số CCCD/CMND Người giám hộ phải gồm đúng 9 hoặc 12 chữ số",
        });
      }
      if (!g?.phone?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardian", "phone"],
          message: "Vui lòng nhập số điện thoại Người giám hộ",
        });
      }
      if (!g?.front_image_url?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardian", "front_image_url"],
          message: "Vui lòng tải lên ảnh mặt trước CCCD Người giám hộ",
        });
      }
      if (!g?.back_image_url?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardian", "back_image_url"],
          message: "Vui lòng tải lên ảnh mặt sau CCCD Người giám hộ",
        });
      }
      if (g?.relationship === "legal_guardian" && !g?.authorization_doc_url?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardian", "authorization_doc_url"],
          message:
            "Người giám hộ hợp pháp (không phải Cha/Mẹ) bắt buộc tải Giấy xác nhận giám hộ / ủy quyền",
        });
      }
    }
  });

export type CandidateDocumentFormValues = z.infer<typeof candidateDocumentSchema>;
