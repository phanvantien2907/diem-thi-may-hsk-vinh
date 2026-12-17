import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { buildTicketWebSocketUrl } from "./use-notification-ws.ts";
import { ensureImageFilename } from "../lib/imageFile.ts";

export type OCRStatus = "IDLE" | "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";

/**
 * Error code 24: Legacy Vietnam CMND (9-digit & 12-digit) expired effective 01/01/2025
 * under Vietnam Law on Identification 2023.
 */
export const OCR_ERROR_CODE_DOCUMENT_EXPIRED = 24;
export const MSG_DOCUMENT_EXPIRED = "Giấy tờ này không còn hiệu lực.";
export const MSG_DOCUMENT_EXPIRED_EN = "This document is no longer valid.";

function parseOCRErrorCode(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim() !== "") {
    const n = Number(raw.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * Purely textual OCR result payload (Zero Biometrics / No Face Matching).
 * Supports modern 12-digit CCCD and 2024 Căn cước cards.
 */
export interface OCRAddressCandidate {
  id: number;
  name: string;
  full_name?: string;
  unit_type: "province" | "district" | "ward";
  province_id?: number;
  district_id?: number;
  score: number;
}

export interface OCRResultData {
  side?: "front" | "back";
  id_number: string;
  full_name: string;
  dob: string;
  gender?: string | null;
  sex?: string | null;
  ethnicity?: string | null;
  religion?: string | null;
  nationality?: string | null;
  address?: string;
  address_province?: string;
  address_district?: string;
  address_ward?: string;
  address_detail?: string;
  province_id?: number | null;
  district_id?: number | null;
  ward_id?: number | null;
  is_legacy_address?: boolean;
  legacy_ward_name?: string;
  address_resolution_status?: string;
  address_candidates?: OCRAddressCandidate[];
  home_town?: string;
  issue_date?: string;
  place_of_issue?: string;
  expiry_date?: string;
}

/**
 * Normalizes and matches an extracted `ethnicity` string against canonical Vietnamese
 * ethnic group options (`ETHNICITIES`), stripping accidental prefixes such as `"Dân tộc: "`.
 */
export function sanitizeOCREthnicity(
  raw?: string | null,
  options: ReadonlyArray<{ value: string; label: string }> = []
): string {
  if (!raw) return "";
  const stripped = raw
    .replace(/^(dân\s*tộc|dan\s*toc|ethnicity)\s*[:.\-]?\s*/i, "")
    .trim();
  if (!stripped) return "";

  const fold = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/['’\-_\s]+/g, " ")
      .trim();

  const targetFolded = fold(stripped);
  if (
    !targetFolded ||
    targetFolded === "null" ||
    targetFolded === "n/a" ||
    targetFolded === "na"
  ) {
    return "";
  }

  for (const opt of options) {
    if (fold(opt.value) === targetFolded || fold(opt.label) === targetFolded) {
      return opt.value;
    }
  }

  return stripped
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/**
 * Normalizes an extracted `religion` string, stripping prefixes such as `"Tôn giáo: "`
 * and canonicalizing `"Không"` / `"Phật giáo"` / `"Công giáo"`.
 */
export function sanitizeOCRReligion(raw?: string | null): string {
  if (!raw) return "";
  const stripped = raw
    .replace(/^(tôn\s*giáo|ton\s*giao|religion)\s*[:.\-]?\s*/i, "")
    .trim();
  if (!stripped) return "";

  const folded = stripped
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .trim();

  if (!folded || folded === "null" || folded === "n/a" || folded === "na") {
    return "";
  }
  if (folded === "khong" || folded === "none" || folded === "khong co") {
    return "Không";
  }
  if (folded === "phat giao" || folded === "phat") return "Phật giáo";
  if (folded === "cong giao" || folded === "thien chua giao") return "Công giáo";
  if (folded === "tin lanh") return "Tin Lành";
  if (folded === "cao dai") return "Cao Đài";
  if (folded === "hoa hao") return "Hòa Hảo";

  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

/**
 * Sanitizes and normalizes an incoming `OCRResultData` payload before hydrating forms.
 */
export function sanitizeOCRPayload(
  raw: Partial<OCRResultData> | null | undefined,
  defaultSide: "front" | "back" = "front"
): OCRResultData | null {
  if (!raw) return null;
  const cleanId = (raw.id_number ?? "")
    .replace(/^(số|so|id|no)\s*[:.\-]?\s*/i, "")
    .trim();
  const cleanName = (raw.full_name ?? "")
    .replace(/^(họ\s*và\s*tên|họ\s*tên|full\s*name)\s*[:.\-]?\s*/i, "")
    .trim();
  const cleanGenderRaw = (raw.gender ?? raw.sex ?? "")
    .replace(/^(giới\s*tính|gioi\s*tinh|sex|gender)\s*[:.\-]?\s*/i, "")
    .trim();

  return {
    ...raw,
    side: raw.side ?? defaultSide,
    id_number: cleanId,
    full_name: cleanName,
    dob: (raw.dob ?? "").trim(),
    gender: cleanGenderRaw || null,
    sex: cleanGenderRaw || null,
    ethnicity: sanitizeOCREthnicity(raw.ethnicity),
    religion: sanitizeOCRReligion(raw.religion),
    nationality: (raw.nationality ?? "")
      .replace(/^(quốc\s*tịch|quoc\s*tich|nationality)\s*[:.\-]?\s*/i, "")
      .trim(),
    address: (raw.address ?? "").trim(),
    address_province: (raw.address_province ?? "").trim(),
    address_district: (raw.address_district ?? "").trim(),
    address_ward: (raw.address_ward ?? "").trim(),
    address_detail: (raw.address_detail ?? "").trim(),
    province_id: typeof raw.province_id === "number" ? raw.province_id : null,
    district_id: typeof raw.district_id === "number" ? raw.district_id : null,
    ward_id: typeof raw.ward_id === "number" ? raw.ward_id : null,
    is_legacy_address: Boolean(raw.is_legacy_address),
    legacy_ward_name: (raw.legacy_ward_name ?? "").trim(),
    address_resolution_status: (raw.address_resolution_status ?? "").trim() || undefined,
    address_candidates: Array.isArray(raw.address_candidates)
      ? raw.address_candidates
      : undefined,
    home_town: (raw.home_town ?? "").trim(),
    issue_date: (raw.issue_date ?? "").trim(),
    place_of_issue: (raw.place_of_issue ?? "").trim(),
    expiry_date: (raw.expiry_date ?? "").trim(),
  };
}

/**
 * Strips Vietnamese diacritics, administrative prefixes ("Tỉnh", "Thành phố", "TP.",
 * "Phường", "P.", "Xã", "X.", "Thị trấn", "TT.", "Quận", "Huyện"), and punctuation
 * for robust fuzzy matching against location dropdown options.
 */
export function normalizeAdminUnitName(
  raw?: string | null,
  unitType: "province" | "ward" | "district" = "ward"
): string {
  if (!raw) return "";
  let s = raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[.,\-_/()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (unitType === "province") {
    s = s.replace(/^(tinh|thanh pho|tp|t)\s+/i, "").trim();
  } else if (unitType === "ward") {
    s = s.replace(/^(phuong|xa|thi tran|p|x|tt)\s+/i, "").trim();
  } else if (unitType === "district") {
    s = s
      .replace(/^(quan|huyen|thi xa|thanh pho|tp|tx|q|h)\s+/i, "")
      .trim();
  }

  // Normalize leading zeros in numbered wards (e.g. "01" -> "1")
  s = s.replace(/\b0+(\d+)\b/g, "$1");
  return s;
}

export function splitVietnameseAddressClientFallback(fullAddress?: string | null): {
  province: string;
  district: string;
  ward: string;
  detail: string;
} {
  if (!fullAddress) {
    return { province: "", district: "", ward: "", detail: "" };
  }
  const parts = fullAddress
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const n = parts.length;
  if (n === 0) return { province: "", district: "", ward: "", detail: "" };
  if (n === 1) return { province: parts[0], district: "", ward: "", detail: "" };
  if (n === 2) {
    return { province: parts[1], district: "", ward: parts[0], detail: "" };
  }
  if (n === 3) {
    return {
      province: parts[2],
      district: parts[1],
      ward: parts[0],
      detail: "",
    };
  }
  return {
    province: parts[n - 1],
    district: parts[n - 2],
    ward: parts[n - 3],
    detail: parts.slice(0, n - 3).join(", "),
  };
}

const LEGACY_PROVINCE_ALIASES: Record<string, string> = {
  "thua thien hue": "hue",
  "ha giang": "tuyen quang",
  "bac kan": "thai nguyen",
  "hoa binh": "phu tho",
  "vinh phuc": "phu tho",
  "bac giang": "bac ninh",
  "hai duong": "hai phong",
  "thai binh": "hung yen",
  "ha nam": "ninh binh",
  "nam dinh": "ninh binh",
  "quang binh": "quang tri",
  "quang nam": "da nang",
  "kon tum": "quang ngai",
  "binh dinh": "gia lai",
  "phu yen": "dak lak",
  "ninh thuan": "khanh hoa",
  "binh thuan": "lam dong",
  "dak nong": "lam dong",
  "binh phuoc": "dong nai",
  "binh duong": "ho chi minh",
  "ba ria vung tau": "ho chi minh",
  "long an": "tay ninh",
  "tien giang": "dong thap",
  "ben tre": "vinh long",
  "tra vinh": "vinh long",
  "kien giang": "an giang",
  "hau giang": "can tho",
  "soc trang": "can tho",
  "bac lieu": "ca mau",
};

const LEGACY_WARD_ALIASES: Record<string, string[]> = {
  "nam loc": ["nam dan", "thuong tan loc", "thien nhan"],
  "nam tan": ["nam dan", "thuong tan loc"],
  "nam thuong": ["nam dan", "thuong tan loc"],
  "thuong tan loc": ["nam dan"],
  "nghi hai": ["cua lo"],
  "nghi hoa": ["cua lo"],
  "nghi huong": ["cua lo"],
  "nghi tan": ["cua lo"],
  "nghi thu": ["cua lo"],
  "nghi thuy": ["cua lo"],
  "thu thuy": ["cua lo"],
  "tan khanh hoa": ["giang thanh"],
  "hoang van thu": ["luong van tri", "hoang van thu"],
};

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array<number>(n + 1);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function similarityRatio(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

/**
 * Matches an extracted `address_province` (or full address tail) against the list of Provinces.
 */
export function matchProvinceByName<T extends { id: number; name: string }>(
  provinces: T[],
  rawProvince?: string | null,
  fullAddress?: string | null
): T | undefined {
  if (!provinces || provinces.length === 0) return undefined;
  const fallback = splitVietnameseAddressClientFallback(fullAddress);
  const candidateRaw = (rawProvince || fallback.province || "").trim();
  const targetNorm = normalizeAdminUnitName(candidateRaw, "province");
  if (!targetNorm) return undefined;

  const targetKeys = [targetNorm];
  const alias = LEGACY_PROVINCE_ALIASES[targetNorm];
  if (alias && !targetKeys.includes(alias)) {
    targetKeys.push(alias);
  }

  for (const key of targetKeys) {
    // 1. Exact normalized match
    const exact = provinces.find(
      (p) => normalizeAdminUnitName(p.name, "province") === key
    );
    if (exact) return exact;

    // 2. Substring / suffix match
    const partial = provinces.find((p) => {
      const pNorm = normalizeAdminUnitName(p.name, "province");
      return pNorm.length > 0 && (pNorm.includes(key) || key.includes(pNorm));
    });
    if (partial) return partial;
  }

  return undefined;
}

/**
 * Matches an extracted `address_ward` (or comma-separated segments of `fullAddress`)
 * against the loaded list of Wards for the selected Province.
 */
export function matchWardByName<T extends { id: number; name: string }>(
  wards: T[],
  rawWard?: string | null,
  fullAddress?: string | null
): T | undefined {
  if (!wards || wards.length === 0) return undefined;
  const fallback = splitVietnameseAddressClientFallback(fullAddress);
  const candidates: string[] = [];
  if (rawWard && rawWard.trim()) {
    candidates.push(rawWard.trim());
  }
  if (fallback.ward && !candidates.includes(fallback.ward)) {
    candidates.push(fallback.ward);
  }
  if (fullAddress) {
    const segments = fullAddress
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const seg of segments) {
      if (!candidates.includes(seg)) {
        candidates.push(seg);
      }
    }
  }

  const normalizedCandidates = candidates
    .map((c) => normalizeAdminUnitName(c, "ward"))
    .filter(Boolean);

  if (normalizedCandidates.length === 0) return undefined;

  // Expand normalized candidates with known pre-merger commune aliases
  const expandedCandidates: string[] = [];
  for (const cand of normalizedCandidates) {
    if (!expandedCandidates.includes(cand)) expandedCandidates.push(cand);
    const aliases = LEGACY_WARD_ALIASES[cand];
    if (aliases) {
      for (const a of aliases) {
        if (!expandedCandidates.includes(a)) expandedCandidates.push(a);
      }
    }
  }

  // 1. Exact normalized match on any candidate (in priority order)
  for (const candNorm of expandedCandidates) {
    const exact = wards.find(
      (w) => normalizeAdminUnitName(w.name, "ward") === candNorm
    );
    if (exact) return exact;
  }

  // 2. Word-boundary / suffix match on primary ward candidate
  const primaryNorm = normalizedCandidates[0];
  const boundaryMatch = wards.find((w) => {
    const wNorm = normalizeAdminUnitName(w.name, "ward");
    return (
      wNorm.length > 1 &&
      (wNorm === primaryNorm ||
        wNorm.endsWith(` ${primaryNorm}`) ||
        primaryNorm.endsWith(` ${wNorm}`))
    );
  });
  if (boundaryMatch) return boundaryMatch;

  // 3. Fuzzy Levenshtein similarity >= 0.85 against primary candidate
  let bestWard: T | undefined;
  let bestScore = 0;
  for (const w of wards) {
    const wNorm = normalizeAdminUnitName(w.name, "ward");
    if (!wNorm) continue;
    const score = similarityRatio(primaryNorm, wNorm);
    if (score >= 0.85 && score > bestScore) {
      bestScore = score;
      bestWard = w;
    }
  }
  return bestWard;
}

/**
 * Infers candidate gender ("male" | "female") from OCR `sex` ("Nam" / "Nữ")
 * or falls back to the 4th digit of a 12-digit Vietnamese CCCD number
 * (even digit = male, odd digit = female).
 *
 * CRITICAL LOGIC FIX:
 * Legacy 9-digit CMNDs physically DO NOT have a gender field printed on them.
 * Under no circumstances may gender be inferred or hallucinated for a 9-digit ID.
 */
export function inferGenderFromOCR(
  rawSex?: string | null,
  idNumber?: string | null
): "male" | "female" | undefined {
  const cleanId = (idNumber ?? "").trim();
  // 9-digit CMND physically has NO gender on card. Never infer or hallucinate.
  if (/^\d{9}$/.test(cleanId)) {
    return undefined;
  }

  if (rawSex) {
    const normalized = rawSex
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d");
    if (normalized === "nam" || normalized === "male" || normalized === "m") {
      return "male";
    }
    if (normalized === "nu" || normalized === "female" || normalized === "f") {
      return "female";
    }
  }

  // Older 12-digit barcode CCCDs (2014) or chip cards: derive from 4th digit if rawSex was omitted
  if (/^\d{12}$/.test(cleanId)) {
    const genderDigit = Number(cleanId[3]);
    if (!Number.isNaN(genderDigit)) {
      return genderDigit % 2 === 0 ? "male" : "female";
    }
  }
  return undefined;
}

const OCR_CLIENT_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

const ocrTaskResultCache = new Map<
  string,
  { data: OCRResultData; timestamp: number }
>();
const ocrFileFingerprintToTask = new Map<
  string,
  { task_id: string; timestamp: number }
>();
const ocrInflightFileUploads = new Map<
  string,
  Promise<{ task_id: string; status: OCRStatus }>
>();
const ocrSourceHashBuffer = new Map<
  string,
  { data: OCRResultData; timestamp: number }
>();

/**
 * Computes a fast SHA-256 fingerprint of the uncropped original file bytes + card side
 * (`${sha256Hex}:${side}`) so subsequent re-crops of the same card resolve from buffer in < 5ms.
 */
export async function computeSourceImageHash(
  file: File | Blob,
  side: "front" | "back" = "front"
): Promise<string> {
  try {
    if (
      typeof crypto !== "undefined" &&
      crypto.subtle &&
      typeof file.arrayBuffer === "function"
    ) {
      const buf = await file.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", buf);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      return `${hex}:${side}`;
    }
  } catch {
    // Fall back to deterministic metadata fingerprint when SubtleCrypto is unavailable
  }
  return `meta:${getOCRFileFingerprint(file, side)}`;
}

export function getBufferedOCRBySourceHash(sourceHash?: string | null): OCRResultData | null {
  if (!sourceHash) return null;
  const entry = ocrSourceHashBuffer.get(sourceHash);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > OCR_CLIENT_CACHE_TTL_MS) {
    ocrSourceHashBuffer.delete(sourceHash);
    return null;
  }
  return entry.data;
}

export function setBufferedOCRBySourceHash(
  sourceHash: string | null | undefined,
  data: OCRResultData
): void {
  if (!sourceHash) return;
  ocrSourceHashBuffer.set(sourceHash, { data, timestamp: Date.now() });
}

export function clearBufferedOCRBySourceHash(sourceHash?: string | null): void {
  if (!sourceHash) return;
  ocrSourceHashBuffer.delete(sourceHash);
}

export function getOCRFileFingerprint(
  file: File | Blob,
  side: "front" | "back" = "front"
): string {
  if (typeof File !== "undefined" && file instanceof File) {
    return `${side}:${file.name}:${file.size}:${file.lastModified}:${file.type}`;
  }
  return `${side}:blob:${file.size}:${file.type}`;
}

export function getCachedOCRResultByTaskId(taskId: string): OCRResultData | null {
  const entry = ocrTaskResultCache.get(taskId);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > OCR_CLIENT_CACHE_TTL_MS) {
    ocrTaskResultCache.delete(taskId);
    return null;
  }
  return entry.data;
}

export interface OCRScannerSnapshot {
  task_id: string | null;
  status: OCRStatus;
  progress: number;
  data: OCRResultData | null;
  error: string | null;
  error_code: number | null;
  is_connected: boolean;
}

export interface UseOCRScannerOptions {
  /** Base HTTP API URL, e.g. "http://localhost:8080" */
  apiBaseUrl: string;
  /** Optional JWT Access Token. Null/undefined operates in Guest-First Mode. */
  token?: string | null;
  /** Fired immediately when `ocr_completed` arrives for the active `task_id` */
  onCompleted?: (data: OCRResultData, taskId: string) => void;
  /** Fired immediately when `ocr_failed` arrives for the active `task_id` */
  onFailed?: (errorMessage: string, taskId: string, errorCode?: number | null) => void;
  /** Custom fetch implementation for unit testing */
  fetchImpl?: typeof fetch;
  /** Custom WebSocket constructor for unit testing */
  WebSocketImpl?: typeof WebSocket;
}

/**
 * External store isolating high-frequency WebSocket progress updates from React's
 * parent component tree so form pages never suffer full-page re-renders.
 */
export class OCRScannerStore {
  private state: OCRScannerSnapshot = {
    task_id: null,
    status: "IDLE",
    progress: 0,
    data: null,
    error: null,
    error_code: null,
    is_connected: false,
  };

  private listeners = new Set<() => void>();

  getSnapshot = (): OCRScannerSnapshot => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  setState(partial: Partial<OCRScannerSnapshot>) {
    this.state = { ...this.state, ...partial };
    this.listeners.forEach((listener) => listener());
  }
}

/**
 * Normalizes DD/MM/YYYY or DD-MM-YYYY strings from OCR into YYYY-MM-DD for `<input type="date">`.
 */
export function normalizeOCRDateToISO(rawDate?: string | null): string {
  if (!rawDate) return "";
  const trimmed = rawDate.trim();
  const match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
  if (!match) {
    return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : "";
  }
  const day = match[1].padStart(2, "0");
  const month = match[2].padStart(2, "0");
  const year = match[3];
  return `${year}-${month}-${day}`;
}

/**
 * Requests a one-time WebSocket ticket supporting BOTH Authenticated Mode (with JWT)
 * and Guest-First Mode (unauthenticated registration flow).
 */
export async function requestGuestOrUserWsTicket(
  apiBaseUrl: string,
  accessToken?: string | null,
  fetchImpl: typeof fetch = fetch
): Promise<{ status: number; ticket: string | null; isGuest: boolean; error?: string }> {
  const cleanBase = apiBaseUrl.replace(/\/+$/, "");
  const endpoint = cleanBase.endsWith("/api/v1")
    ? `${cleanBase}/ws/ticket`
    : `${cleanBase}/api/v1/ws/ticket`;

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  const isGuest = !accessToken;
  if (accessToken) {
    headers["Authorization"] = `Bearer ${accessToken}`;
  }

  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(isGuest ? { guest: true } : {}),
    });

    if (!res.ok) {
      return {
        status: res.status,
        ticket: null,
        isGuest,
        error: `HTTP_${res.status}`,
      };
    }

    const json = await res.json().catch(() => null);
    const ticket = json?.data?.ticket ?? json?.ticket ?? null;
    if (typeof ticket !== "string" || !ticket) {
      return {
        status: res.status,
        ticket: null,
        isGuest,
        error: "INVALID_TICKET_PAYLOAD",
      };
    }

    return { status: res.status, ticket, isGuest };
  } catch (err) {
    return {
      status: 0,
      ticket: null,
      isGuest,
      error: err instanceof Error ? err.message : "NETWORK_ERROR",
    };
  }
}

/**
 * Builds the WebSocket URL for either a one-time ticket (`?ticket=...`) or
 * a guest-mode task subscription (`?task_id=...`).
 */
export function buildOCRWebSocketUrl(
  apiBaseUrl: string,
  ticket?: string | null,
  taskId?: string | null
): string {
  if (ticket) {
    return buildTicketWebSocketUrl(apiBaseUrl, ticket);
  }
  const cleanBase = apiBaseUrl.replace(/\/+$/, "").replace(/\/api\/v1$/, "");
  const wsBase = cleanBase.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
  const query = taskId ? `?task_id=${encodeURIComponent(taskId)}` : "";
  return `${wsBase}/ws${query}`;
}

export interface UploadOCROptions {
  sourceImageHash?: string;
  forceRescan?: boolean;
  signal?: AbortSignal;
}

export class OCRUploadAbortedError extends Error {
  constructor(message = "Đã hủy tải ảnh CCCD / Căn cước.") {
    super(message);
    this.name = "OCRUploadAbortedError";
  }
}

export function isOCRUploadAbortedError(err: unknown): err is OCRUploadAbortedError {
  if (err instanceof OCRUploadAbortedError) return true;
  if (err && typeof err === "object" && "name" in err) {
    const name = String((err as { name?: unknown }).name);
    return name === "OCRUploadAbortedError" || name === "AbortError";
  }
  return false;
}

function classifyOCRUploadHttpFailure(status: number, serverMessage?: string | null): string {
  const trimmed = typeof serverMessage === "string" ? serverMessage.trim() : "";
  if (trimmed) return trimmed;
  if (status === 401 || status === 403) {
    return "Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.";
  }
  if (status === 413) {
    return "Kích thước ảnh vượt quá giới hạn tối đa (5MB).";
  }
  if (status === 429) {
    return "Thao tác quá nhanh. Vui lòng chờ vài giây rồi thử lại.";
  }
  if (status >= 500) {
    return "Máy chủ quét giấy tờ đang bận hoặc bảo trì. Vui lòng thử lại sau.";
  }
  return `Tải ảnh CCCD / Căn cước lên thất bại (HTTP ${status}).`;
}

/**
 * Uploads an ID card image (`multipart/form-data`) to `POST /api/v1/cccd/upload`
 * in either Guest Mode (`token = null`) or Authenticated Mode.
 */
export async function uploadOCRDocumentFile(
  apiBaseUrl: string,
  file: File | Blob,
  token?: string | null,
  fetchImpl: typeof fetch = fetch,
  side: "front" | "back" = "front",
  options?: UploadOCROptions
): Promise<{ task_id: string; status: OCRStatus }> {
  const isDefaultFetch = fetchImpl === fetch;
  const forceRescan = Boolean(options?.forceRescan);
  const fingerprint = getOCRFileFingerprint(file, side);

  if (isDefaultFetch && !forceRescan) {
    // 1. Check if identical file already has a completed OCR result cached in memory (saves Gemini API tokens)
    const cachedTask = ocrFileFingerprintToTask.get(fingerprint);
    if (
      cachedTask &&
      Date.now() - cachedTask.timestamp <= OCR_CLIENT_CACHE_TTL_MS &&
      getCachedOCRResultByTaskId(cachedTask.task_id)
    ) {
      return {
        task_id: cachedTask.task_id,
        status: "COMPLETED",
      };
    }

    // 2. Deduplicate concurrent in-flight uploads of the exact same file
    const inflight = ocrInflightFileUploads.get(fingerprint);
    if (inflight) {
      return inflight;
    }
  }

  const buildMultipartBody = (): FormData => {
    const fd = new FormData();
    // Primary field `image` matches backend c.FormFile("image") without overriding multipart Content-Type boundary
    fd.append("image", file, ensureImageFilename(file));
    fd.append("side", side);
    if (options?.sourceImageHash) {
      fd.append("source_image_hash", options.sourceImageHash);
    }
    if (forceRescan) {
      fd.append("force_rescan", "true");
    }
    return fd;
  };

  const doUpload = async (): Promise<{ task_id: string; status: OCRStatus }> => {
    const cleanBase = apiBaseUrl.replace(/\/+$/, "");
    const endpoint = cleanBase.endsWith("/api/v1")
      ? `${cleanBase}/cccd/upload`
      : `${cleanBase}/api/v1/cccd/upload`;

    const baseHeaders: Record<string, string> = {};
    if (token) {
      baseHeaders["Authorization"] = `Bearer ${token}`;
    }

    const headersWithCustom: Record<string, string> = { ...baseHeaders };
    let hasCustomHeaders = false;
    if (options?.sourceImageHash) {
      headersWithCustom["X-Source-Image-Hash"] = options.sourceImageHash;
      hasCustomHeaders = true;
    }
    if (forceRescan) {
      headersWithCustom["X-Force-Rescan"] = "true";
      hasCustomHeaders = true;
    }

    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: headersWithCustom,
        body: buildMultipartBody(),
        signal: options?.signal,
      });
    } catch (err) {
      if (isOCRUploadAbortedError(err) || options?.signal?.aborted) {
        throw new OCRUploadAbortedError();
      }

      // Resilient fallback: if an upstream proxy/CORS preflight rejects custom X-* headers (TypeError),
      // retry once without custom X-* headers so FormData fields (`source_image_hash`, `force_rescan`) still reach Go.
      if (hasCustomHeaders) {
        try {
          response = await fetchImpl(endpoint, {
            method: "POST",
            headers: baseHeaders,
            body: buildMultipartBody(),
            signal: options?.signal,
          });
        } catch (retryErr) {
          if (isOCRUploadAbortedError(retryErr) || options?.signal?.aborted) {
            throw new OCRUploadAbortedError();
          }
          const detail = retryErr instanceof Error ? retryErr.message : String(retryErr);
          console.error("[OCR Upload Network/CORS Failure]", { endpoint, detail });
          throw new Error(
            "Không thể kết nối tới máy chủ xử lý giấy tờ (lỗi mạng hoặc CORS). Vui lòng kiểm tra kết nối và thử lại."
          );
        }
      } else {
        const detail = err instanceof Error ? err.message : String(err);
        console.error("[OCR Upload Network/CORS Failure]", { endpoint, detail });
        throw new Error(
          "Không thể kết nối tới máy chủ xử lý giấy tờ (lỗi mạng hoặc CORS). Vui lòng kiểm tra kết nối và thử lại."
        );
      }
    }

    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.success || !body?.data?.task_id) {
      const serverMsg =
        (typeof body?.error === "string" ? body.error : body?.error?.message) ||
        body?.msg ||
        body?.message ||
        null;
      console.error("[OCR Upload HTTP Failure]", {
        endpoint,
        status: response.status,
        message: serverMsg,
      });
      throw new Error(classifyOCRUploadHttpFailure(response.status, serverMsg));
    }

    const taskId = String(body.data.task_id);
    if (isDefaultFetch) {
      ocrFileFingerprintToTask.set(fingerprint, {
        task_id: taskId,
        timestamp: Date.now(),
      });
    }

    return {
      task_id: taskId,
      status: (body.data.status as OCRStatus) ?? "QUEUED",
    };
  };

  if (!isDefaultFetch) {
    return doUpload();
  }

  const uploadPromise = doUpload().finally(() => {
    ocrInflightFileUploads.delete(fingerprint);
  });
  ocrInflightFileUploads.set(fingerprint, uploadPromise);
  return uploadPromise;
}

/**
 * Pure frame parser that processes a raw WebSocket JSON message and updates the store
 * if the message matches the active `task_id`.
 */
export function processOCRWebSocketFrame(
  rawMessage: string,
  store: OCRScannerStore,
  activeTaskId: string | null,
  onCompleted?: (data: OCRResultData, taskId: string) => void,
  onFailed?: (errorMessage: string, taskId: string, errorCode?: number | null) => void
): boolean {
  try {
    const raw = JSON.parse(rawMessage);
    const eventType: string | undefined = raw?.event || raw?.type;
    if (
      eventType !== "ocr_progress" &&
      eventType !== "ocr_completed" &&
      eventType !== "ocr_back_completed" &&
      eventType !== "ocr_failed"
    ) {
      return false;
    }

    const inner = raw?.data ?? raw?.payload ?? raw;
    const incomingTaskId: string | undefined = inner?.task_id ?? raw?.task_id;

    if (activeTaskId && incomingTaskId && incomingTaskId !== activeTaskId) {
      return false;
    }

    const resolvedTaskId = incomingTaskId ?? activeTaskId ?? "";

    if (eventType === "ocr_progress") {
      store.setState({
        task_id: resolvedTaskId || null,
        status: (inner?.status as OCRStatus) ?? "PROCESSING",
        progress: typeof inner?.progress === "number" ? inner.progress : 50,
        error: null,
      });
      return true;
    }

    if (eventType === "ocr_completed" || eventType === "ocr_back_completed") {
      const rawExtracted: OCRResultData | null = inner?.data ?? null;
      console.log("OCR_PAYLOAD_RECEIVED", rawExtracted);
      const extracted = sanitizeOCRPayload(
        rawExtracted,
        eventType === "ocr_back_completed" ? "back" : "front"
      );
      if (extracted && resolvedTaskId) {
        ocrTaskResultCache.set(resolvedTaskId, {
          data: extracted,
          timestamp: Date.now(),
        });
      }
      store.setState({
        task_id: resolvedTaskId || null,
        status: "COMPLETED",
        progress: 100,
        data: extracted,
        error: null,
      });

      if (extracted && onCompleted) {
        onCompleted(extracted, resolvedTaskId);
      }
      return true;
    }

    if (eventType === "ocr_failed") {
      const errorCode = parseOCRErrorCode(
        inner?.error_code ?? inner?.errorCode ?? raw?.error_code ?? raw?.errorCode
      );
      const errMsg: string =
        errorCode === OCR_ERROR_CODE_DOCUMENT_EXPIRED
          ? MSG_DOCUMENT_EXPIRED
          : inner?.message ??
            raw?.message ??
            inner?.error ??
            raw?.error ??
            "Dịch vụ bận, vui lòng thử lại hoặc nhập thủ công.";
      store.setState({
        task_id: resolvedTaskId || null,
        status: "FAILED",
        progress: 0,
        data: null,
        error: errMsg,
        error_code: errorCode,
      });

      if (onFailed) {
        onFailed(errMsg, resolvedTaskId, errorCode);
      }
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

export type OCRPollStepResult =
  | "inactive"
  | "settled"
  | "completed"
  | "failed"
  | "pending";

export interface PollOCRJobStatusParams {
  taskId: string;
  apiBaseUrl: string;
  token?: string | null;
  fetchImpl?: typeof fetch;
  store: OCRScannerStore;
  isTaskActive?: (taskId: string) => boolean;
  onCompleted?: (data: OCRResultData, taskId: string) => void;
  onFailed?: (errorMessage: string, taskId: string, errorCode?: number | null) => void;
}

/**
 * Queries `GET /api/v1/cccd/jobs/:id` once to synchronize OCR task status.
 * Used both by fallback interval polling and immediately on WebSocket reconnect (H-06b).
 */
export async function pollOCRJobStatusOnce({
  taskId,
  apiBaseUrl,
  token,
  fetchImpl,
  store,
  isTaskActive,
  onCompleted,
  onFailed,
}: PollOCRJobStatusParams): Promise<OCRPollStepResult> {
  if (!fetchImpl || !taskId) return "inactive";
  if (isTaskActive && !isTaskActive(taskId)) return "inactive";

  const currentStatus = store.getSnapshot().status;
  if (currentStatus === "COMPLETED" || currentStatus === "FAILED") {
    return "settled";
  }

  const cleanBase = apiBaseUrl.replace(/\/+$/, "");
  const endpoint = cleanBase.endsWith("/api/v1")
    ? `${cleanBase}/cccd/jobs/${encodeURIComponent(taskId)}`
    : `${cleanBase}/api/v1/cccd/jobs/${encodeURIComponent(taskId)}`;

  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    const res = await fetchImpl(endpoint, { method: "GET", headers });
    if (!res.ok) return "pending";
    const body = await res.json().catch(() => null);
    const payload = body?.data;
    if (!payload) return "pending";

    if (
      payload.event === "ocr_completed" ||
      payload.event === "ocr_back_completed" ||
      payload.status === "COMPLETED"
    ) {
      const rawExtracted: OCRResultData | null = payload.data ?? null;
      console.log("OCR_PAYLOAD_RECEIVED", rawExtracted);
      const extracted = sanitizeOCRPayload(
        rawExtracted,
        payload.event === "ocr_back_completed" || payload.side === "back"
          ? "back"
          : "front"
      );
      if (extracted) {
        ocrTaskResultCache.set(taskId, {
          data: extracted,
          timestamp: Date.now(),
        });
        store.setState({
          task_id: taskId,
          status: "COMPLETED",
          progress: 100,
          data: extracted,
          error: null,
        });
        onCompleted?.(extracted, taskId);
        return "completed";
      }
      return "pending";
    }

    if (payload.event === "ocr_failed" || payload.status === "FAILED") {
      const errorCode = parseOCRErrorCode(
        payload.error_code ?? payload.errorCode
      );
      const errMsg =
        errorCode === OCR_ERROR_CODE_DOCUMENT_EXPIRED
          ? MSG_DOCUMENT_EXPIRED
          : payload.error || "Không thể trích xuất văn bản từ ảnh CCCD / Căn cước.";
      store.setState({
        task_id: taskId,
        status: "FAILED",
        progress: 0,
        data: null,
        error: errMsg,
        error_code: errorCode,
      });
      onFailed?.(errMsg, taskId, errorCode);
      return "failed";
    }

    return "pending";
  } catch {
    return "pending";
  }
}

/**
 * Triggers immediate job-status reconciliation when WebSocket reconnects while a scan
 * is still pending locally (H-06b), recovering results completed during the drop window.
 */
export async function syncOCRJobOnWebSocketOpen(
  wasReconnect: boolean,
  params: PollOCRJobStatusParams
): Promise<OCRPollStepResult | "skipped"> {
  if (!wasReconnect) return "skipped";
  return pollOCRJobStatusOnce(params);
}

export function useOCRScanner({
  apiBaseUrl,
  token,
  onCompleted,
  onFailed,
  fetchImpl = typeof fetch !== "undefined" ? fetch : undefined,
  WebSocketImpl = typeof WebSocket !== "undefined" ? WebSocket : undefined,
}: UseOCRScannerOptions) {
  const storeRef = useRef<OCRScannerStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new OCRScannerStore();
  }
  const store = storeRef.current;

  const wsRef = useRef<WebSocket | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timeoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const activeTaskIdRef = useRef<string | null>(null);
  const completedTaskIdsRef = useRef<Set<string>>(new Set());
  const onCompletedRef = useRef(onCompleted);
  const onFailedRef = useRef(onFailed);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const stopTimeout = useCallback(() => {
    if (timeoutTimerRef.current) {
      clearTimeout(timeoutTimerRef.current);
      timeoutTimerRef.current = null;
    }
  }, []);

  const stopReconnect = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    reconnectAttemptsRef.current = 0;
  }, []);

  useEffect(() => {
    onCompletedRef.current = onCompleted;
    onFailedRef.current = onFailed;
  }, [onCompleted, onFailed]);

  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot
  );

  const handleTaskCompletedOnce = useCallback(
    (data: OCRResultData, taskId: string) => {
      stopPolling();
      stopTimeout();
      stopReconnect();
      if (taskId && completedTaskIdsRef.current.has(taskId)) {
        return;
      }
      if (taskId) {
        completedTaskIdsRef.current.add(taskId);
      }
      onCompletedRef.current?.(data, taskId);
    },
    [stopPolling, stopReconnect, stopTimeout]
  );

  const handleTaskFailedOnce = useCallback(
    (errMsg: string, taskId: string, errorCode?: number | null) => {
      stopPolling();
      stopTimeout();
      stopReconnect();
      if (taskId && completedTaskIdsRef.current.has(taskId)) {
        return;
      }
      if (taskId) {
        completedTaskIdsRef.current.add(taskId);
      }
      onFailedRef.current?.(errMsg, taskId, errorCode);
    },
    [stopPolling, stopReconnect, stopTimeout]
  );

  const startTimeoutSafeguard = useCallback(
    (taskId: string) => {
      stopTimeout();
      timeoutTimerRef.current = setTimeout(() => {
        const currentStatus = store.getSnapshot().status;
        if (
          currentStatus === "COMPLETED" ||
          currentStatus === "FAILED" ||
          currentStatus === "IDLE"
        ) {
          return;
        }
        const timeoutMsg = "Dịch vụ bận, vui lòng thử lại hoặc nhập thủ công.";
        store.setState({
          task_id: taskId || null,
          status: "FAILED",
          progress: 0,
          error: timeoutMsg,
        });
        handleTaskFailedOnce(timeoutMsg, taskId);
      }, 15000);
    },
    [handleTaskFailedOnce, stopTimeout, store]
  );

  const startFallbackPolling = useCallback(
    (taskId: string) => {
      stopPolling();
      if (!fetchImpl || !taskId) return;

      let attempts = 0;
      const maxAttempts = 22; // ~55s total fallback window

      pollTimerRef.current = setInterval(async () => {
        if (activeTaskIdRef.current !== taskId) {
          stopPolling();
          return;
        }
        const currentStatus = store.getSnapshot().status;
        if (currentStatus === "COMPLETED" || currentStatus === "FAILED") {
          stopPolling();
          return;
        }

        attempts += 1;
        if (attempts > maxAttempts) {
          stopPolling();
          const timeoutMsg =
            "Quá thời gian chờ phản hồi từ dịch vụ đọc giấy tờ. Vui lòng kiểm tra mạng và thử lại.";
          store.setState({
            task_id: taskId,
            status: "FAILED",
            progress: 0,
            error: timeoutMsg,
          });
          handleTaskFailedOnce(timeoutMsg, taskId);
          return;
        }

        const result = await pollOCRJobStatusOnce({
          taskId,
          apiBaseUrl,
          token,
          fetchImpl,
          store,
          isTaskActive: (id) => activeTaskIdRef.current === id,
          onCompleted: handleTaskCompletedOnce,
          onFailed: handleTaskFailedOnce,
        });
        if (
          result === "inactive" ||
          result === "settled" ||
          result === "completed" ||
          result === "failed"
        ) {
          stopPolling();
        }
      }, 2500);
    },
    [
      apiBaseUrl,
      fetchImpl,
      handleTaskCompletedOnce,
      handleTaskFailedOnce,
      stopPolling,
      store,
      token,
    ]
  );

  const ensureWebSocketConnected = useCallback(
    async (taskId?: string | null) => {
      if (!WebSocketImpl || !fetchImpl) {
        return;
      }
      if (
        wsRef.current &&
        (wsRef.current.readyState === WebSocketImpl.OPEN ||
          wsRef.current.readyState === WebSocketImpl.CONNECTING)
      ) {
        return;
      }

      // Request ticket in either Guest Mode (token = null) or Authenticated Mode
      const ticketRes = await requestGuestOrUserWsTicket(
        apiBaseUrl,
        token,
        fetchImpl
      );
      const wsUrl = buildOCRWebSocketUrl(
        apiBaseUrl,
        ticketRes.ticket,
        taskId ?? activeTaskIdRef.current
      );

      const ws = new WebSocketImpl(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        const wasReconnect = reconnectAttemptsRef.current > 0;
        store.setState({ is_connected: true });
        reconnectAttemptsRef.current = 0;

        if (wasReconnect && activeTaskIdRef.current) {
          void syncOCRJobOnWebSocketOpen(true, {
            taskId: activeTaskIdRef.current,
            apiBaseUrl,
            token,
            fetchImpl,
            store,
            isTaskActive: (id) => activeTaskIdRef.current === id,
            onCompleted: handleTaskCompletedOnce,
            onFailed: handleTaskFailedOnce,
          });
        }
      };

      ws.onmessage = (msgEvent: MessageEvent) => {
        processOCRWebSocketFrame(
          String(msgEvent.data),
          store,
          activeTaskIdRef.current,
          handleTaskCompletedOnce,
          handleTaskFailedOnce
        );
      };

      ws.onclose = (ev: CloseEvent) => {
        store.setState({ is_connected: false });
        wsRef.current = null;

        // Auto-reconnect with exponential backoff if closed unexpectedly while scan is pending
        const currentStatus = store.getSnapshot().status;
        if (
          ev?.code !== 1000 &&
          (currentStatus === "PROCESSING" || currentStatus === "QUEUED") &&
          reconnectAttemptsRef.current < 3
        ) {
          const delay = Math.pow(2, reconnectAttemptsRef.current) * 1000; // 1s, 2s, 4s
          reconnectAttemptsRef.current += 1;
          reconnectTimerRef.current = setTimeout(() => {
            const s = store.getSnapshot().status;
            if (s === "PROCESSING" || s === "QUEUED") {
              void ensureWebSocketConnected(activeTaskIdRef.current).catch(() => null);
            }
          }, delay);
        }
      };
    },
    [
      WebSocketImpl,
      apiBaseUrl,
      fetchImpl,
      handleTaskCompletedOnce,
      handleTaskFailedOnce,
      store,
      token,
    ]
  );

  /**
   * Optimistic UX (< 50ms): Immediately activates the scanning skeleton before HTTP upload finishes.
   * Works without any user JWT token (Guest-First Mode).
   */
  const startOptimisticScan = useCallback(() => {
    stopPolling();
    stopReconnect();
    activeTaskIdRef.current = null;
    store.setState({
      task_id: null,
      status: "QUEUED",
      progress: 15,
      data: null,
      error: null,
    });
    startTimeoutSafeguard("");
    void ensureWebSocketConnected(null).catch(() => null);
  }, [ensureWebSocketConnected, startTimeoutSafeguard, stopPolling, stopReconnect, store]);

  /**
   * Binds the active `task_id` returned by `POST /api/v1/cccd/upload` (`202 Accepted`).
   * Automatically resolves from client-side cache if the exact same image was already scanned,
   * and starts HTTP polling fallback in case WebSocket drops.
   */
  const subscribeTask = useCallback(
    async (taskId: string) => {
      activeTaskIdRef.current = taskId;

      // Fast-path: if this task_id already has a cached OCR result on the client, complete immediately (0 network/API tokens)
      const cachedData = getCachedOCRResultByTaskId(taskId);
      if (cachedData) {
        completedTaskIdsRef.current.delete(taskId);
        stopTimeout();
        stopReconnect();
        store.setState({
          task_id: taskId,
          status: "COMPLETED",
          progress: 100,
          data: cachedData,
          error: null,
        });
        handleTaskCompletedOnce(cachedData, taskId);
        return;
      }

      const current = store.getSnapshot();
      store.setState({
        task_id: taskId,
        status: current.status === "IDLE" ? "QUEUED" : current.status,
        progress: Math.max(current.progress, 25),
        error: null,
      });
      startTimeoutSafeguard(taskId);
      startFallbackPolling(taskId);
      await ensureWebSocketConnected(taskId);
    },
    [
      ensureWebSocketConnected,
      handleTaskCompletedOnce,
      startFallbackPolling,
      startTimeoutSafeguard,
      stopReconnect,
      stopTimeout,
      store,
    ]
  );

  const markFailed = useCallback(
    (errorMessage: string) => {
      stopPolling();
      stopTimeout();
      stopReconnect();
      store.setState({
        status: "FAILED",
        progress: 0,
        error: errorMessage,
      });
    },
    [stopPolling, stopReconnect, stopTimeout, store]
  );

  const resetScanner = useCallback(() => {
    stopPolling();
    stopTimeout();
    stopReconnect();
    activeTaskIdRef.current = null;
    store.setState({
      task_id: null,
      status: "IDLE",
      progress: 0,
      data: null,
      error: null,
      error_code: null,
    });
  }, [stopPolling, stopReconnect, stopTimeout, store]);

  useEffect(() => {
    return () => {
      stopPolling();
      stopTimeout();
      stopReconnect();
      if (wsRef.current) {
        wsRef.current.close(1000, "Component unmounted");
        wsRef.current = null;
      }
    };
  }, [stopPolling, stopReconnect, stopTimeout]);

  const hydrateFromBuffer = useCallback(
    (bufferedData: OCRResultData) => {
      stopPolling();
      stopTimeout();
      stopReconnect();
      const bufferTaskId = "source-buffer-hit";
      activeTaskIdRef.current = bufferTaskId;
      store.setState({
        task_id: bufferTaskId,
        status: "COMPLETED",
        progress: 100,
        data: bufferedData,
        error: null,
      });
      onCompletedRef.current?.(bufferedData, bufferTaskId);
    },
    [stopPolling, stopReconnect, stopTimeout, store]
  );

  return {
    ...snapshot,
    startOptimisticScan,
    subscribeTask,
    markFailed,
    resetScanner,
    hydrateFromBuffer,
  };
}
