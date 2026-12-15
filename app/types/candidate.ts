/**
 * Types cho Module Candidate (Hồ sơ thí sinh)
 * Tham chiếu: API Documentation — Section 3. Module Candidate
 */

// ─── Enums ────────────────────────────────────────────────────────────────────

export type CandidateGender = "male" | "female" | "other";
export type DocumentType = "cccd" | "passport" | "birth_certificate";
export type GuardianRelationship = "father" | "mother" | "legal_guardian";
export type VerificationStatus = "pending" | "verified" | "rejected";

// ─── Candidate Profile ────────────────────────────────────────────────────────

/** Request body cho POST /api/v1/me/candidate-profile */
export interface CreateCandidateRequest {
  full_name: string;
  full_name_cn?: string;
  dob: string; // YYYY-MM-DD
  gender: CandidateGender;
  ethnicity?: string;
  religion?: string;
  nationality?: string;
  chinese_study_years?: number;
}

/** Request body cho PATCH /api/v1/me/candidate-profile */
export interface UpdateCandidateRequest {
  full_name?: string;
  full_name_cn?: string;
  ethnicity?: string;
  religion?: string;
  nationality?: string;
  chinese_study_years?: number;
}

/** Response DTO từ GET/POST /api/v1/me/candidate-profile */
export interface CandidateResponseDTO {
  id: number;
  account_id: number;
  full_name: string;
  full_name_cn: string | null;
  dob: string; // ISO datetime
  gender: CandidateGender;
  ethnicity: string | null;
  religion: string | null;
  birthplace: string | null;
  nationality: string;
  mother_tongue: string | null;
  chinese_study_years: number | null;
  is_under_14?: boolean;
  version?: number;
}

// ─── Guardian (Người giám hộ cho thí sinh < 14 tuổi chưa có CCCD) ────────────

export interface GuardianInfoInput {
  full_name: string;
  relationship: GuardianRelationship;
  id_number: string;
  phone: string;
  email?: string;
  front_image_url: string;
  back_image_url: string;
  authorization_doc_url?: string;
  version?: number;
}

export interface GuardianResponseDTO {
  id: number;
  candidate_id: number;
  full_name: string;
  relationship: GuardianRelationship;
  id_number: string;
  phone: string;
  email?: string | null;
  front_image_url: string;
  back_image_url: string;
  authorization_doc_url?: string | null;
  version: number;
}

export interface AdminGuardianResponseDTO extends GuardianResponseDTO {
  has_front_image: boolean;
  has_back_image: boolean;
  has_authorization_doc: boolean;
  pii_locked: boolean;
}

// ─── Candidate Documents ──────────────────────────────────────────────────────

/** Request body cho POST /api/v1/me/candidate-profile/documents */
export interface CreateDocumentRequest {
  doc_type: DocumentType;
  doc_number: string;
  issue_date: string; // YYYY-MM-DD
  issue_place: string;
  front_image_url: string;
  back_image_url?: string;
  portrait_image_url: string;
  ward_id?: number;
  address_detail?: string;
  guardian?: GuardianInfoInput;
}

/** Response DTO từ documents endpoint */
export interface DocumentResponseDTO {
  id: number;
  candidate_id: number;
  doc_type: DocumentType;
  doc_number: string;
  issue_date: string;
  issue_place: string;
  front_image_url: string;
  back_image_url: string | null;
  portrait_image_url: string;
  verification_status: VerificationStatus;
  rejection_reason: string | null;
  ward_id?: number | null;
  province_id?: number | null;
  address_detail?: string | null;
  guardian?: GuardianResponseDTO | null;
  version?: number;
}

/** Kết quả tiền kiểm định ảnh chân dung (POST /api/v1/me/candidate-profile/validate-portrait) */
export interface ValidatePortraitResponseDTO {
  valid: boolean;
  has_face?: boolean;
  has_glasses?: boolean;
  is_white_background?: boolean;
  is_blurred?: boolean;
  is_too_dark?: boolean;
  brightness?: number;
  reasons?: string[];
  rejection_reason?: string;
}

export interface CandidateStatusInfo {
  isRejected: boolean;
  rejectionReason: string | null;
  verificationStatus: VerificationStatus | null;
  hasProfile: boolean;
  hasDocument: boolean;
  latestDocument?: DocumentResponseDTO | null;
  profile?: CandidateResponseDTO | null;
}

// ─── Cloudinary Upload ────────────────────────────────────────────────────────

/** Response từ GET /api/v1/me/candidate-profile/upload-signature */
export interface CloudinarySignatureDTO {
  signature: string;
  timestamp: number;
  api_key: string;
  cloud_name: string;
  folder: string;
}

// ─── Location ─────────────────────────────────────────────────────────────────

export interface Province {
  id: number;
  code: string;
  name: string;
}

export interface Ward {
  id: number;
  province_id: number;
  code: string;
  name: string;
  type: string;
}
