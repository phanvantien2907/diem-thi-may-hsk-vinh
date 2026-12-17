import * as React from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Camera,
  Check,
  CheckCircle2,
  X,
  XCircle,
  AlertCircle,
  ShieldCheck,
  Users,
  Loader2,
  Save,
  Crop,
} from "lucide-react";

import {
  candidateDocumentSchema,
  type CandidateDocumentFormValues,
} from "~/lib/schemas/candidate";
import type {
  DocumentResponseDTO,
  Province,
  Ward,
  CloudinarySignatureDTO,
  ValidatePortraitResponseDTO,
} from "~/types/candidate";
import {
  validateImageFile,
  uploadToCloudinary,
} from "~/lib/cloudinary";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Badge } from "~/components/ui/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "~/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { FormCombobox, type ComboboxOption } from "~/components/ui/form-combobox";
import { ImageDropzone } from "~/components/candidate/ImageDropzone";
import { ImageCropDialog } from "~/components/candidate/ImageCropDialog";
import { IMAGE_ACCEPT_JPG_PNG } from "~/lib/imageFile";
import {
  evaluateIdCardAspectRatio,
  readImageDimensions,
  rotateImageFile90Deg,
  validateIdCardQuickCheck,
  validatePortraitQuickCheck,
  type CropDialogMode,
} from "~/lib/imageTransform";
import {
  useOCRScanner,
  uploadOCRDocumentFile,
  isOCRUploadAbortedError,
  computeSourceImageHash,
  getBufferedOCRBySourceHash,
  setBufferedOCRBySourceHash,
  normalizeOCRDateToISO,
  matchProvinceByName,
  matchWardByName,
  splitVietnameseAddressClientFallback,
  OCR_ERROR_CODE_DOCUMENT_EXPIRED,
  MSG_DOCUMENT_EXPIRED,
  type OCRResultData,
} from "~/hooks/useOCRScanner";
import { mergeStandardWardsFallback } from "~/lib/constants/locations";
import {
  GUARDIAN_RELATIONSHIP_LABEL_MAP,
  GUARDIAN_RELATIONSHIP_OPTIONS,
  isUnder14OnDate,
} from "~/lib/age-policy";
import { toast } from "~/components/ui/toast";

// ─── Props ────────────────────────────────────────────────────────────────────
interface DocumentFormProps {
  /** Giấy tờ hiện có (null = chưa upload) */
  document: DocumentResponseDTO | null;
  /** Danh sách Tỉnh/Thành phố từ server loader */
  provinces: Province[];
  /** Danh sách Xã/Phường ban đầu từ server loader */
  initialWards: Ward[];
  /** Token JWT để gọi API lấy upload signature */
  token: string;
  /** API base URL */
  apiBaseUrl: string;
  /** Callback lưu/tạo tài khoản + hồ sơ Mục 1 trước khi upload ảnh và lưu Mục 2; trả về JWT hợp lệ */
  onEnsureAuthAndProfile?: () => Promise<string>;
  /** Callback khi submit form thành công */
  onSubmit: (data: CandidateDocumentFormValues, overrideToken?: string) => Promise<void>;
  /** Callback kiểm tra tính hợp lệ của ảnh chân dung (Pre-validation API 3.7) */
  onValidatePortrait?: (portraitUrl: string) => Promise<ValidatePortraitResponseDTO>;
  /** Callback đồng bộ dữ liệu OCR (Họ tên, Ngày sinh) sang ProfileForm mà không re-render toàn trang */
  onOCRDataExtracted?: (data: OCRResultData) => void;
  /** Disabled khi chưa có profile */
  disabled?: boolean;
  /** Số CCCD tự động điền từ tài khoản */
  userCccd?: string;
  /** Ngày sinh hiện tại của thí sinh (YYYY-MM-DD) để kiểm tra mốc dưới 14 tuổi (Điều 19 Luật Căn cước 2023) */
  candidateDob?: string;
  /** Giới tính hiện tại của thí sinh để tự động chuyển sang biểu mẫu Người giám hộ real-time khi < 14 tuổi */
  candidateGender?: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function formatDateForInput(isoDate: string | null | undefined): string {
  if (!isoDate) return "";
  return isoDate.slice(0, 10);
}

const BASE_DOC_TYPE_OPTIONS = [
  { value: "cccd", label: "Căn cước công dân / Căn cước" },
  { value: "passport", label: "Hộ chiếu" },
] as const;

const BIRTH_CERT_DOC_TYPE_OPTION = {
  value: "birth_certificate",
  label: "Giấy khai sinh / Số định danh (< 14 tuổi chưa có CCCD)",
} as const;

const DOC_TYPE_LABEL_MAP: Record<string, string> = {
  cccd: "Căn cước công dân / Căn cước",
  passport: "Hộ chiếu",
  birth_certificate: "Giấy khai sinh / Số định danh (< 14 tuổi)",
};

// ─── Component ────────────────────────────────────────────────────────────────
export const DocumentForm = React.memo(function DocumentForm({
  document,
  provinces,
  initialWards,
  token,
  apiBaseUrl,
  onEnsureAuthAndProfile,
  onSubmit,
  onValidatePortrait,
  onOCRDataExtracted,
  disabled = false,
  userCccd,
  candidateDob,
  candidateGender,
}: DocumentFormProps) {
  const isCandidateUnder14 = React.useMemo(
    () => isUnder14OnDate(candidateDob),
    [candidateDob]
  );
  const shouldAutoSwitchToGuardian =
    isCandidateUnder14 && Boolean(candidateGender?.trim());
  const userSelectedDocTypeRef = React.useRef(false);

  const availableDocTypeOptions = React.useMemo(() => {
    if (isCandidateUnder14 || document?.doc_type === "birth_certificate") {
      return [...BASE_DOC_TYPE_OPTIONS, BIRTH_CERT_DOC_TYPE_OPTION];
    }
    return [...BASE_DOC_TYPE_OPTIONS];
  }, [document?.doc_type, isCandidateUnder14]);
  // Province/Ward state
  const [wards, setWards] = React.useState<Ward[]>(() =>
    mergeStandardWardsFallback(
      initialWards,
      document?.province_id ? String(document.province_id) : "",
      provinces
    )
  );
  const [selectedProvinceId, setSelectedProvinceId] = React.useState<string>(
    document?.province_id ? String(document.province_id) : ""
  );
  const [loadingWards, setLoadingWards] = React.useState(false);

  // Upload state per image
  const [uploading, setUploading] = React.useState<Record<string, boolean>>({});
  const [uploadingStage, setUploadingStage] = React.useState<string | undefined>();
  const [isPortraitValidated, setIsPortraitValidated] = React.useState(
    document?.verification_status === "verified"
  );

  // Pending files chờ upload lên Cloudinary khi nhấn nút "Lưu giấy tờ"
  const [pendingFiles, setPendingFiles] = React.useState<{
    portrait_image_url?: File;
    front_image_url?: File;
    back_image_url?: File;
  }>({});
  const [pendingGuardianFiles, setPendingGuardianFiles] = React.useState<{
    front_image_url?: File;
    back_image_url?: File;
    authorization_doc_url?: File;
  }>({});
  const [guardianPreviewUrls, setGuardianPreviewUrls] = React.useState<{
    front_image_url?: string;
    back_image_url?: string;
    authorization_doc_url?: string;
  }>({});

  // Local object URLs để hiển thị preview ngay lập tức
  const [previewUrls, setPreviewUrls] = React.useState<{
    portrait_image_url?: string;
    front_image_url?: string;
    back_image_url?: string;
  }>({});
  const previewUrlsRef = React.useRef(previewUrls);
  previewUrlsRef.current = previewUrls;

  // Dọn dẹp blob URLs khi unmount
  React.useEffect(() => {
    return () => {
      Object.values(previewUrlsRef.current).forEach((url) => {
        if (url && url.startsWith("blob:")) {
          URL.revokeObjectURL(url);
        }
      });
    };
  }, []);

  const [isSaving, setIsSaving] = React.useState(false);
  const [submitStage, setSubmitStage] = React.useState<string | undefined>();
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  // Cache file gốc cho cả 3 khung ảnh (Portrait, CCCD Front, CCCD Back) để hỗ trợ "Chỉnh sửa khung hình"
  const [originalFiles, setOriginalFiles] = React.useState<{
    portrait_image_url?: File;
    front_image_url?: File;
    back_image_url?: File;
  }>({});
  const [cropSession, setCropSession] = React.useState<{
    open: boolean;
    field: "portrait_image_url" | "front_image_url" | "back_image_url" | null;
  }>({ open: false, field: null });
  const [portraitRejectionError, setPortraitRejectionError] =
    React.useState<string | null>(null);

  // CCCD soft warnings (ảnh dọc / lệch tỉ lệ 1.58:1) và trạng thái xoay 90°
  const [cccdSoftWarnings, setCccdSoftWarnings] = React.useState<{
    front_image_url?: string | null;
    back_image_url?: string | null;
  }>({});
  const [rotatingCccd, setRotatingCccd] = React.useState<{
    front_image_url?: boolean;
    back_image_url?: boolean;
  }>({});

  // Cloudinary signature cache
  const signatureRef = React.useRef<CloudinarySignatureDTO | null>(null);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    watch,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CandidateDocumentFormValues>({
    resolver: zodResolver(candidateDocumentSchema),
    defaultValues: {
      doc_type: document?.doc_type ?? "cccd",
      doc_number: document?.doc_number || userCccd || "",
      issue_date: formatDateForInput(document?.issue_date),
      issue_place: document?.issue_place ?? "",
      front_image_url: document?.front_image_url ?? "",
      back_image_url: document?.back_image_url ?? "",
      portrait_image_url: document?.portrait_image_url ?? "",
      ward_id: document?.ward_id ?? undefined,
      address_detail: document?.address_detail ?? "",
      guardian: document?.guardian
        ? {
          full_name: document.guardian.full_name ?? "",
          relationship: document.guardian.relationship,
          id_number: document.guardian.id_number ?? "",
          phone: document.guardian.phone ?? "",
          email: document.guardian.email ?? "",
          front_image_url: document.guardian.front_image_url ?? "",
          back_image_url: document.guardian.back_image_url ?? "",
          authorization_doc_url: document.guardian.authorization_doc_url ?? "",
          version: document.guardian.version,
        }
        : undefined,
    },
  });

  const activeDocType = watch("doc_type");
  const guardianRelationship = watch("guardian.relationship");
  const guardianFrontUrl = watch("guardian.front_image_url");
  const guardianBackUrl = watch("guardian.back_image_url");
  const guardianAuthDocUrl = watch("guardian.authorization_doc_url");

  // Real-time auto-switch:
  // - Khi thí sinh < 14 tuổi và đã chọn Giới tính (chưa chủ động chọn loại giấy tờ khác và chưa có hồ sơ CCCD/Hộ chiếu đã lưu)
  //   -> tự động chuyển ngay sang Giấy khai sinh & mở biểu mẫu Người giám hộ.
  // - Khi ngày sinh đổi thành >= 14 tuổi -> tự động chuyển về CCCD/Hộ chiếu theo Điều 19 Luật Căn cước 2023.
  React.useEffect(() => {
    if (
      shouldAutoSwitchToGuardian &&
      !userSelectedDocTypeRef.current &&
      (!document || document.doc_type === "birth_certificate") &&
      activeDocType !== "birth_certificate"
    ) {
      setValue("doc_type", "birth_certificate", {
        shouldValidate: false,
        shouldDirty: true,
      });
      return;
    }

    if (
      candidateDob &&
      !isCandidateUnder14 &&
      activeDocType === "birth_certificate"
    ) {
      userSelectedDocTypeRef.current = false;
      setValue("doc_type", "cccd", { shouldValidate: true });
      toast.add({
        type: "warning",
        title: "Đã chuyển sang CCCD / Hộ chiếu",
        description:
          "Theo Điều 19 Luật Căn cước 2023, thí sinh từ đủ 14 tuổi trở lên bắt buộc dùng CCCD/CMND hoặc Hộ chiếu.",
      });
    }
  }, [
    activeDocType,
    candidateDob,
    document,
    isCandidateUnder14,
    setValue,
    shouldAutoSwitchToGuardian,
  ]);

  React.useEffect(() => {
    if (document) {
      reset({
        doc_type: document.doc_type ?? "cccd",
        doc_number: document.doc_number || userCccd || "",
        issue_date: formatDateForInput(document.issue_date),
        issue_place: document.issue_place ?? "",
        front_image_url: document.front_image_url ?? "",
        back_image_url: document.back_image_url ?? "",
        portrait_image_url: document.portrait_image_url ?? "",
        ward_id: document.ward_id ?? undefined,
        address_detail: document.address_detail ?? "",
        guardian: document.guardian
          ? {
            full_name: document.guardian.full_name ?? "",
            relationship: document.guardian.relationship,
            id_number: document.guardian.id_number ?? "",
            phone: document.guardian.phone ?? "",
            email: document.guardian.email ?? "",
            front_image_url: document.guardian.front_image_url ?? "",
            back_image_url: document.guardian.back_image_url ?? "",
            authorization_doc_url: document.guardian.authorization_doc_url ?? "",
            version: document.guardian.version,
          }
          : undefined,
      });
      setIsPortraitValidated(document.verification_status === "verified");
      if (document.province_id) {
        setSelectedProvinceId(String(document.province_id));
      }
    }
  }, [document, reset, userCccd]);

  // Auto-fill doc_number from user CCCD if empty
  React.useEffect(() => {
    if (!document?.doc_number && userCccd) {
      setValue("doc_number", userCccd, { shouldValidate: false });
    }
  }, [document?.doc_number, userCccd, setValue]);

  // ─── Real-time WebSocket OCR Auto-Fill (Zero Full-Page Re-render) ───────────
  const pendingOcrWardRef = React.useRef<{
    provinceId: string;
    wardId?: number | null;
    ward?: string;
    fullAddress?: string;
    detail?: string;
    district?: string;
    isLegacy?: boolean;
  } | null>(null);

  const applyPendingWardMatch = React.useCallback(
    (loadedWards: Ward[], provinceId: string) => {
      const pending = pendingOcrWardRef.current;
      if (!pending || pending.provinceId !== provinceId) return;
      pendingOcrWardRef.current = null;

      const matchedById =
        typeof pending.wardId === "number" && pending.wardId > 0
          ? loadedWards.find((w) => Number(w.id) === Number(pending.wardId))
          : undefined;
      const matchedWard =
        matchedById ??
        matchWardByName(loadedWards, pending.ward, pending.fullAddress);
      if (matchedWard) {
        setValue("ward_id", matchedWard.id, {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
        const cleanDetail = (pending.detail || pending.district || "").trim();
        setValue("address_detail", cleanDetail, {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      } else {
        const fallbackDetail =
          [pending.detail, pending.ward, pending.district]
            .filter(Boolean)
            .join(", ") ||
          pending.fullAddress ||
          "";
        if (fallbackDetail) {
          setValue("address_detail", fallbackDetail, {
            shouldValidate: true,
            shouldDirty: true,
            shouldTouch: true,
          });
        }
      }
    },
    [setValue]
  );

  const applyOCRAddressToFields = React.useCallback(
    (ocrData: OCRResultData) => {
      const fullAddr = (ocrData.address || ocrData.home_town || "").trim();
      const fallbackParts = splitVietnameseAddressClientFallback(fullAddr);

      const provinceCandidate = (
        ocrData.address_province ||
        fallbackParts.province ||
        ""
      ).trim();
      const districtCandidate = (
        ocrData.address_district ||
        fallbackParts.district ||
        ""
      ).trim();
      const wardCandidate = (
        ocrData.address_ward ||
        fallbackParts.ward ||
        ""
      ).trim();
      const detailCandidate = (
        ocrData.address_detail ||
        fallbackParts.detail ||
        ""
      ).trim();

      const matchedProvince =
        (typeof ocrData.province_id === "number" && ocrData.province_id > 0
          ? provinces.find((p) => Number(p.id) === Number(ocrData.province_id))
          : undefined) ??
        matchProvinceByName(provinces, provinceCandidate, fullAddr);

      if (ocrData.is_legacy_address) {
        toast.add({
          type: "info",
          title: "Đã ánh xạ địa chỉ cũ",
          description: ocrData.legacy_ward_name
            ? `Đơn vị cũ "${ocrData.legacy_ward_name}" đã được tự động ánh xạ sang đơn vị hành chính mới tương ứng.`
            : "Địa chỉ cũ trên giấy tờ đã được ánh xạ tự động sang đơn vị hành chính mới tương ứng.",
        });
      }

      if (matchedProvince) {
        const targetProvinceId = String(matchedProvince.id);
        if (
          selectedProvinceId === targetProvinceId &&
          !loadingWards &&
          wards.length > 0
        ) {
          pendingOcrWardRef.current = null;
          const matchedWardById =
            typeof ocrData.ward_id === "number" && ocrData.ward_id > 0
              ? wards.find((w) => Number(w.id) === Number(ocrData.ward_id))
              : undefined;
          const matchedWard =
            matchedWardById ??
            matchWardByName(wards, wardCandidate, fullAddr);
          if (matchedWard) {
            setValue("ward_id", matchedWard.id, {
              shouldValidate: true,
              shouldDirty: true,
              shouldTouch: true,
            });
            const cleanDetail = detailCandidate || districtCandidate;
            setValue("address_detail", cleanDetail, {
              shouldValidate: true,
              shouldDirty: true,
              shouldTouch: true,
            });
          } else {
            const fallbackDetail =
              [detailCandidate, wardCandidate, districtCandidate]
                .filter(Boolean)
                .join(", ") || fullAddr;
            setValue("address_detail", fallbackDetail, {
              shouldValidate: true,
              shouldDirty: true,
              shouldTouch: true,
            });
          }
        } else {
          pendingOcrWardRef.current = {
            provinceId: targetProvinceId,
            wardId: ocrData.ward_id,
            ward: wardCandidate,
            fullAddress: fullAddr,
            detail: detailCandidate,
            district: districtCandidate,
            isLegacy: ocrData.is_legacy_address,
          };
          setSelectedProvinceId(targetProvinceId);
          setValue("ward_id", undefined);
          setValue(
            "address_detail",
            detailCandidate || districtCandidate || fullAddr,
            {
              shouldValidate: true,
              shouldDirty: true,
              shouldTouch: true,
            }
          );
        }
        return;
      }

      if (detailCandidate || fullAddr) {
        setValue("address_detail", detailCandidate || fullAddr, {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      }
    },
    [loadingWards, provinces, selectedProvinceId, setValue, wards]
  );

  const applyOCRDataToDocumentFields = React.useCallback(
    (ocrData: OCRResultData) => {
      const cleanId = (ocrData.id_number || "").trim();
      if (cleanId) {
        setValue("doc_type", "cccd", {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
        setValue("doc_number", cleanId, {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
        // Tự động điền Nơi cấp chuẩn cho CCCD 12 số nếu đang trống
        const currentIssuePlace = (watch("issue_place") || "").trim();
        if (/^\d{12}$/.test(cleanId) && !currentIssuePlace) {
          setValue("issue_place", "Cục Cảnh sát QLHC về TTXH", {
            shouldValidate: true,
            shouldDirty: true,
            shouldTouch: true,
          });
        }
      }
      if (ocrData.issue_date) {
        const isoIssueDate = normalizeOCRDateToISO(ocrData.issue_date);
        if (isoIssueDate) {
          setValue("issue_date", isoIssueDate, {
            shouldValidate: true,
            shouldDirty: true,
            shouldTouch: true,
          });
        }
      }
      if (ocrData.place_of_issue) {
        setValue("issue_place", ocrData.place_of_issue.trim(), {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      }
      if (
        ocrData.address ||
        ocrData.home_town ||
        ocrData.address_province ||
        ocrData.address_ward ||
        ocrData.address_detail
      ) {
        applyOCRAddressToFields(ocrData);
      }
    },
    [applyOCRAddressToFields, setValue, watch]
  );

  const sourceHashesRef = React.useRef<{
    front_image_url?: string;
    back_image_url?: string;
  }>({});

  const handleOCRCompleted = React.useCallback(
    (ocrData: OCRResultData) => {
      const frontHash = sourceHashesRef.current.front_image_url;
      if (frontHash) {
        setBufferedOCRBySourceHash(frontHash, ocrData);
      }
      applyOCRDataToDocumentFields(ocrData);
      onOCRDataExtracted?.(ocrData);
      toast.add({
        type: "success",
        title: "Đã tự động điền thông tin CCCD / Căn cước",
        description: "Vui lòng kiểm tra lại các trường thông tin trước khi lưu.",
        timeout: 4000,
      });
    },
    [applyOCRDataToDocumentFields, onOCRDataExtracted]
  );

  const handleBackOCRCompleted = React.useCallback(
    (ocrData: OCRResultData) => {
      const backHash = sourceHashesRef.current.back_image_url;
      if (backHash) {
        setBufferedOCRBySourceHash(backHash, ocrData);
      }
      if (ocrData.issue_date) {
        const isoIssueDate = normalizeOCRDateToISO(ocrData.issue_date);
        if (isoIssueDate) {
          setValue("issue_date", isoIssueDate, {
            shouldValidate: true,
            shouldDirty: true,
            shouldTouch: true,
          });
        }
      }
      const placeOfIssue = (ocrData.place_of_issue || "").trim();
      if (placeOfIssue) {
        setValue("issue_place", placeOfIssue, {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      }
      if (
        ocrData.address ||
        ocrData.address_province ||
        ocrData.address_ward
      ) {
        applyOCRAddressToFields(ocrData);
      }
      if (ocrData.ethnicity || ocrData.religion) {
        onOCRDataExtracted?.({
          ...ocrData,
          side: "back",
        });
      }
      toast.add({
        type: "success",
        title: "Đã tự động điền thông tin mặt sau CCCD",
        description: "Ngày cấp và nơi cấp đã được cập nhật tự động.",
        timeout: 4000,
      });
    },
    [applyOCRAddressToFields, onOCRDataExtracted, setValue]
  );

  const clearRejectedIdSlot = React.useCallback(
    (fieldName: "front_image_url" | "back_image_url") => {
      const oldPreview = previewUrlsRef.current[fieldName];
      if (oldPreview && oldPreview.startsWith("blob:")) {
        URL.revokeObjectURL(oldPreview);
      }
      setPreviewUrls((prev) => {
        const next = { ...prev };
        delete next[fieldName];
        return next;
      });
      setPendingFiles((prev) => {
        const next = { ...prev };
        delete next[fieldName];
        return next;
      });
      setValue(fieldName, "", { shouldValidate: true, shouldDirty: true });
    },
    [setValue]
  );

  const {
    status: ocrStatus,
    progress: ocrProgress,
    startOptimisticScan,
    subscribeTask,
    markFailed,
    hydrateFromBuffer: hydrateFrontFromBuffer,
  } = useOCRScanner({
    apiBaseUrl,
    token,
    onCompleted: handleOCRCompleted,
    onFailed: (errMsg, _taskId, errorCode) => {
      if (errorCode === OCR_ERROR_CODE_DOCUMENT_EXPIRED || errMsg === MSG_DOCUMENT_EXPIRED) {
        clearRejectedIdSlot("front_image_url");
        toast.add({
          type: "error",
          title: MSG_DOCUMENT_EXPIRED,
          description:
            "CMND cũ (9 số và 12 số) đã hết hiệu lực từ 01/01/2025. Vui lòng sử dụng thẻ CCCD / Căn cước (12 số) hoặc nhập thủ công.",
        });
        return;
      }
      toast.add({
        type: "error",
        title: "Quét tự động CCCD / Căn cước thất bại",
        description: errMsg,
      });
    },
  });

  const {
    status: backOcrStatus,
    progress: backOcrProgress,
    startOptimisticScan: startBackOptimisticScan,
    subscribeTask: subscribeBackTask,
    markFailed: markBackFailed,
    hydrateFromBuffer: hydrateBackFromBuffer,
  } = useOCRScanner({
    apiBaseUrl,
    token,
    onCompleted: handleBackOCRCompleted,
    onFailed: (errMsg, _taskId, errorCode) => {
      if (errorCode === OCR_ERROR_CODE_DOCUMENT_EXPIRED || errMsg === MSG_DOCUMENT_EXPIRED) {
        clearRejectedIdSlot("back_image_url");
        toast.add({
          type: "error",
          title: MSG_DOCUMENT_EXPIRED,
          description:
            "CMND cũ (9 số và 12 số) đã hết hiệu lực từ 01/01/2025. Vui lòng sử dụng thẻ CCCD / Căn cước (12 số).",
        });
        return;
      }
      toast.add({
        type: "error",
        title: "Quét mặt sau CCCD / Căn cước thất bại",
        description: errMsg,
      });
    },
  });

  // ─── Tải ảnh giấy tờ Người giám hộ thuần túy (TUYỆT ĐỐI KHÔNG dùng AI OCR) ─
  function handleGuardianFileSelect(
    file: File,
    field: "front_image_url" | "back_image_url" | "authorization_doc_url"
  ) {
    const quickErr = validateIdCardQuickCheck(file);
    if (quickErr) {
      toast.add({
        type: "error",
        title: "Định dạng hoặc dung lượng không hợp lệ",
        description: quickErr,
      });
      return;
    }
    const localUrl = URL.createObjectURL(file);
    setGuardianPreviewUrls((prev) => {
      const old = prev[field];
      if (old && old.startsWith("blob:")) URL.revokeObjectURL(old);
      return { ...prev, [field]: localUrl };
    });
    setPendingGuardianFiles((prev) => ({ ...prev, [field]: file }));
    setValue(`guardian.${field}`, localUrl, { shouldValidate: true, shouldDirty: true });
  }

  function handleGuardianImageClear(
    field: "front_image_url" | "back_image_url" | "authorization_doc_url"
  ) {
    setGuardianPreviewUrls((prev) => {
      const old = prev[field];
      if (old && old.startsWith("blob:")) URL.revokeObjectURL(old);
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setPendingGuardianFiles((prev) => {
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setValue(`guardian.${field}`, "", { shouldValidate: true });
  }

  const isOcrScanningFront =
    ocrStatus === "QUEUED" || ocrStatus === "PROCESSING";
  const isOcrScanningBack =
    backOcrStatus === "QUEUED" || backOcrStatus === "PROCESSING";

  const inspectCccdOrientation = React.useCallback(
    (file: File, field: "front_image_url" | "back_image_url") => {
      readImageDimensions(file)
        .then(({ width, height }) => {
          const res = evaluateIdCardAspectRatio(width, height);
          setCccdSoftWarnings((prev) => ({
            ...prev,
            [field]: res.warningMessage,
          }));
        })
        .catch(() => {
          setCccdSoftWarnings((prev) => ({ ...prev, [field]: null }));
        });
    },
    []
  );

  // Đồng bộ dữ liệu OCR và file mặt trước từ khung "Quét nhanh" ở đầu trang
  React.useEffect(() => {
    const handleDocAutoFill = (evt: Event) => {
      const customEvt = evt as CustomEvent<OCRResultData>;
      if (!customEvt.detail) return;
      applyOCRDataToDocumentFields(customEvt.detail);
    };

    const handleFrontFileSync = (evt: Event) => {
      const customEvt = evt as CustomEvent<{ file?: File }>;
      const file = customEvt.detail?.file;
      if (!file) return;
      const currentPreview = previewUrlsRef.current.front_image_url;
      if (currentPreview && currentPreview.startsWith("blob:")) {
        URL.revokeObjectURL(currentPreview);
      }
      const preview = URL.createObjectURL(file);
      setPreviewUrls((prev) => ({ ...prev, front_image_url: preview }));
      setPendingFiles((prev) => ({ ...prev, front_image_url: file }));
      setOriginalFiles((prev) => ({ ...prev, front_image_url: file }));
      setValue("front_image_url", preview, { shouldValidate: true });
      inspectCccdOrientation(file, "front_image_url");
    };

    window.addEventListener("hsk:ocr-autofill-document", handleDocAutoFill);
    window.addEventListener("hsk:ocr-front-file", handleFrontFileSync);
    return () => {
      window.removeEventListener("hsk:ocr-autofill-document", handleDocAutoFill);
      window.removeEventListener("hsk:ocr-front-file", handleFrontFileSync);
    };
  }, [applyOCRDataToDocumentFields, inspectCccdOrientation, setValue]);

  const portraitUrl = watch("portrait_image_url");
  const frontUrl = watch("front_image_url");
  const backUrl = watch("back_image_url");

  // ─── Load wards when province changes ───────────────────────────────────────
  React.useEffect(() => {
    if (!selectedProvinceId) {
      setWards([]);
      return;
    }

    // Reuse initial wards if the selected province is the same as the initial document's province
    if (document?.province_id && selectedProvinceId === String(document.province_id)) {
      const mergedInitial = mergeStandardWardsFallback(
        initialWards,
        selectedProvinceId,
        provinces
      );
      setWards(mergedInitial);
      applyPendingWardMatch(mergedInitial, selectedProvinceId);
      return;
    }

    setLoadingWards(true);
    fetch(`${apiBaseUrl}/api/v1/locations/provinces/${selectedProvinceId}/wards`)
      .then((res) => res.json())
      .then((result: { data: Ward[] }) => {
        const loadedWards = result.data ?? [];
        const mergedWards = mergeStandardWardsFallback(
          loadedWards,
          selectedProvinceId,
          provinces
        );
        setWards(mergedWards);
        applyPendingWardMatch(mergedWards, selectedProvinceId);
      })
      .catch((err) => {
        console.error(err);
        const fallbackWards = mergeStandardWardsFallback(
          [],
          selectedProvinceId,
          provinces
        );
        if (fallbackWards.length > 0) {
          setWards(fallbackWards);
          applyPendingWardMatch(fallbackWards, selectedProvinceId);
        }
      })
      .finally(() => setLoadingWards(false));
  }, [selectedProvinceId, apiBaseUrl, document?.province_id, initialWards, provinces, applyPendingWardMatch]);

  async function ensureUploadSignature(): Promise<CloudinarySignatureDTO> {
    if (signatureRef.current) {
      return signatureRef.current;
    }
    const response = await fetch(
      `${apiBaseUrl}/api/v1/me/candidate-profile/upload-signature`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!response.ok) {
      throw new Error("Không thể lấy chữ ký upload lên máy chủ.");
    }
    const result = (await response.json()) as { data: CloudinarySignatureDTO };
    signatureRef.current = result.data;
    return result.data;
  }

  async function runPortraitValidationApi(
    uploadedPortraitUrl: string
  ): Promise<ValidatePortraitResponseDTO> {
    if (onValidatePortrait) {
      return onValidatePortrait(uploadedPortraitUrl);
    }
    const valRes = await fetch(
      `${apiBaseUrl}/api/v1/me/candidate-profile/validate-portrait`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ portrait_image_url: uploadedPortraitUrl }),
      }
    );
    const valJson = await valRes.json().catch(() => null);
    if (!valRes.ok || !valJson?.data) {
      throw new Error(
        valJson?.msg || "Không thể kiểm tra ảnh chân dung qua AI."
      );
    }
    return valJson.data as ValidatePortraitResponseDTO;
  }

  function clearRejectedCroppedPortraitOnly() {
    const currentPreview = previewUrlsRef.current.portrait_image_url;
    if (currentPreview && currentPreview.startsWith("blob:")) {
      URL.revokeObjectURL(currentPreview);
    }
    setPreviewUrls((prev) => {
      const next = { ...prev };
      delete next.portrait_image_url;
      return next;
    });
    setPendingFiles((prev) => {
      const next = { ...prev };
      delete next.portrait_image_url;
      return next;
    });
    setValue("portrait_image_url", "", { shouldValidate: false });
    setIsPortraitValidated(false);
  }

  // ─── Xác nhận ảnh chân dung 3×4 (600×800 px) từ Modal: hiển thị preview + upload Cloudinary + check AI ngay ───
  async function handlePortraitCropConfirm(croppedFile: File) {
    setPortraitRejectionError(null);
    setSubmitError(null);
    setIsPortraitValidated(false);

    const oldPreview = previewUrlsRef.current.portrait_image_url;
    if (oldPreview && oldPreview.startsWith("blob:")) {
      URL.revokeObjectURL(oldPreview);
    }
    const localPreview = URL.createObjectURL(croppedFile);
    setPreviewUrls((prev) => ({ ...prev, portrait_image_url: localPreview }));
    setValue("portrait_image_url", localPreview, { shouldValidate: true });

    // Nếu đang ở chế độ Khách (chưa tạo hồ sơ / chưa có JWT): giữ file đã cắt sẵn sàng để kiểm định khi nộp
    if (!token) {
      setPendingFiles((prev) => ({ ...prev, portrait_image_url: croppedFile }));
      toast.add({
        type: "info",
        title: "Đã cắt ảnh 3×4 (600×800 px)",
        description:
          "Ảnh sẽ tự động được tải lên và kiểm định AI ngay khi bạn tạo hồ sơ và lưu giấy tờ.",
      });
      return;
    }

    setUploading((prev) => ({ ...prev, portrait_image_url: true }));
    setUploadingStage("Đang tải ảnh 3×4 lên Cloudinary...");
    try {
      let signature = await ensureUploadSignature();
      let uploadedPortraitUrl: string;
      try {
        uploadedPortraitUrl = await uploadToCloudinary(croppedFile, signature);
      } catch {
        // Chữ ký hết hạn -> làm mới 1 lần
        signatureRef.current = null;
        signature = await ensureUploadSignature();
        uploadedPortraitUrl = await uploadToCloudinary(croppedFile, signature);
      }

      setUploadingStage("AI đang kiểm định ảnh 3×4...");
      const valData = await runPortraitValidationApi(uploadedPortraitUrl);

      if (!valData.valid) {
        // Bị từ chối: xóa preview/file đã cắt sai nhưng GIỮ NGUYÊN originalPortraitFile để thí sinh cắt lại ngay
        clearRejectedCroppedPortraitOnly();
        const reason =
          valData.rejection_reason ||
          (valData.reasons && valData.reasons.length > 0
            ? `Ảnh chân dung không hợp lệ: ${valData.reasons.join(" ")}`
            : "Ảnh không đáp ứng tiêu chuẩn thi HSK (phải phông nền trắng, không đeo kính, rõ nét).");

        setPortraitRejectionError(reason);
        setSubmitError(reason);
        toast.add({
          type: "error",
          title: "Ảnh chân dung chưa đạt chuẩn",
          description: `${reason} Bạn có thể bấm "Cắt lại ảnh gốc" hoặc "Chọn ảnh khác".`,
        });
        return;
      }

      // Hợp lệ: gắn trực tiếp URL Cloudinary đã đạt chuẩn vào form (không cần upload lại khi bấm Lưu)
      URL.revokeObjectURL(localPreview);
      setPreviewUrls((prev) => {
        const next = { ...prev };
        delete next.portrait_image_url;
        return next;
      });
      setPendingFiles((prev) => {
        const next = { ...prev };
        delete next.portrait_image_url;
        return next;
      });
      setValue("portrait_image_url", uploadedPortraitUrl, {
        shouldValidate: true,
        shouldDirty: true,
        shouldTouch: true,
      });
      setIsPortraitValidated(true);
      toast.add({
        type: "success",
        title: "Ảnh chân dung đạt tiêu chuẩn 3×4 cm!",
        description: "Ảnh đã sẵn sàng để lưu vào hồ sơ dự thi HSK.",
      });
    } catch (err) {
      // Lỗi mạng tạm thời: giữ lại ảnh đã cắt trong pendingFiles để thử lại khi bấm Lưu giấy tờ
      setPendingFiles((prev) => ({ ...prev, portrait_image_url: croppedFile }));
      const msg =
        err instanceof Error
          ? err.message
          : "Không thể kiểm định ảnh chân dung lúc này.";
      setPortraitRejectionError(msg);
      toast.add({
        type: "error",
        title: "Lỗi kiểm tra ảnh chân dung",
        description: msg,
      });
    } finally {
      setUploading((prev) => ({ ...prev, portrait_image_url: false }));
      setUploadingStage(undefined);
    }
  }

  // ─── Xoay ảnh CCCD 90° không cắt xén ────────────────────────────────────────
  async function handleRotateCccdImage(
    fieldName: "front_image_url" | "back_image_url"
  ) {
    const source =
      pendingFiles[fieldName] ||
      previewUrls[fieldName] ||
      (fieldName === "front_image_url" ? frontUrl : backUrl);
    if (!source || rotatingCccd[fieldName]) return;

    setRotatingCccd((prev) => ({ ...prev, [fieldName]: true }));
    try {
      const { file: rotatedFile, width, height } = await rotateImageFile90Deg(
        source,
        fieldName === "front_image_url" ? "cccd_front.jpg" : "cccd_back.jpg"
      );

      const oldPreview = previewUrlsRef.current[fieldName];
      if (oldPreview && oldPreview.startsWith("blob:")) {
        URL.revokeObjectURL(oldPreview);
      }
      const nextPreview = URL.createObjectURL(rotatedFile);
      setPreviewUrls((prev) => ({ ...prev, [fieldName]: nextPreview }));
      setPendingFiles((prev) => ({ ...prev, [fieldName]: rotatedFile }));
      setValue(fieldName, nextPreview, {
        shouldValidate: true,
        shouldDirty: true,
      });
      setCccdSoftWarnings((prev) => ({
        ...prev,
        [fieldName]: evaluateIdCardAspectRatio(width, height).warningMessage,
      }));
    } catch (err) {
      toast.add({
        type: "error",
        title: "Không thể xoay ảnh",
        description:
          err instanceof Error ? err.message : "Vui lòng chọn lại tệp ảnh gốc.",
      });
    } finally {
      setRotatingCccd((prev) => ({ ...prev, [fieldName]: false }));
    }
  }

  // ─── Sau khi xác nhận cắt CCCD (Enter / click): gắn preview & kích hoạt OCR (Zero-API fast path nếu đã buffer) ───
  async function handleCccdCropConfirm(
    croppedFile: File,
    fieldName: "front_image_url" | "back_image_url",
    options?: { forceRescan?: boolean; sourceFileOverride?: File }
  ) {
    const currentPreview = previewUrlsRef.current[fieldName];
    if (currentPreview && currentPreview.startsWith("blob:")) {
      URL.revokeObjectURL(currentPreview);
    }

    const preview = URL.createObjectURL(croppedFile);
    setPreviewUrls((prev) => ({ ...prev, [fieldName]: preview }));
    setPendingFiles((prev) => ({ ...prev, [fieldName]: croppedFile }));
    setValue(fieldName, preview, { shouldValidate: true, shouldDirty: true });

    // Chế độ thí sinh < 14 tuổi (Giấy khai sinh + Người giám hộ): CHỈ tải ảnh thuần túy, TUYỆT ĐỐI KHÔNG gọi AI OCR.
    if (watch("doc_type") === "birth_certificate") {
      return;
    }

    inspectCccdOrientation(croppedFile, fieldName);

    const side = fieldName === "front_image_url" ? "front" : "back";
    const sourceFile = options?.sourceFileOverride ?? originalFiles[fieldName] ?? croppedFile;
    let sourceHash: string | undefined;
    try {
      sourceHash = await computeSourceImageHash(sourceFile, side);
      sourceHashesRef.current[fieldName] = sourceHash;
    } catch {
      sourceHash = undefined;
    }

    // Zero-API Re-Crop Fast Path: nếu ảnh gốc đã OCR thành công trong bộ đệm RAM và không yêu cầu quét lại AI
    if (!options?.forceRescan && sourceHash) {
      const buffered = getBufferedOCRBySourceHash(sourceHash);
      if (buffered) {
        if (fieldName === "front_image_url") {
          hydrateFrontFromBuffer(buffered);
        } else {
          hydrateBackFromBuffer(buffered);
        }
        return;
      }
    }

    if (fieldName === "front_image_url") {
      startOptimisticScan();
      void uploadOCRDocumentFile(apiBaseUrl, croppedFile, token || null, fetch, "front", {
        sourceImageHash: sourceHash,
        forceRescan: options?.forceRescan,
      })
        .then((res) => {
          void subscribeTask(res.task_id);
        })
        .catch((err) => {
          if (isOCRUploadAbortedError(err)) return;
          const msg =
            err instanceof Error
              ? err.message
              : "Không thể kết nối dịch vụ quét tự động CMND/CCCD.";
          markFailed(msg);
          toast.add({
            type: "error",
            title: "Quét tự động CMND/CCCD thất bại",
            description: msg,
          });
        });
      return;
    }

    startBackOptimisticScan();
    void uploadOCRDocumentFile(apiBaseUrl, croppedFile, token || null, fetch, "back", {
      sourceImageHash: sourceHash,
      forceRescan: options?.forceRescan,
    })
      .then((res) => {
        void subscribeBackTask(res.task_id);
      })
      .catch((err) => {
        if (isOCRUploadAbortedError(err)) return;
        const msg =
          err instanceof Error
            ? err.message
            : "Không thể kết nối dịch vụ quét mặt sau CMND/CCCD.";
        markBackFailed(msg);
        toast.add({
          type: "error",
          title: "Quét mặt sau CMND/CCCD thất bại",
          description: msg,
        });
      });
  }

  function handleForceRescanCccd(fieldName: "front_image_url" | "back_image_url") {
    const fileToScan = pendingFiles[fieldName] ?? originalFiles[fieldName];
    if (!fileToScan) return;
    void handleCccdCropConfirm(fileToScan, fieldName, { forceRescan: true });
  }

  // ─── Chọn / thả file cục bộ: chặn gọi API ngay, mở ImageCropDialog trước ────
  function handleFileSelect(
    file: File,
    fieldName: "portrait_image_url" | "front_image_url" | "back_image_url"
  ) {
    const quickErr =
      fieldName === "portrait_image_url"
        ? validatePortraitQuickCheck(file)
        : validateIdCardQuickCheck(file);

    if (quickErr) {
      toast.add({
        type: "error",
        title: "Định dạng hoặc dung lượng không hợp lệ",
        description: quickErr,
      });
      return;
    }

    // Lưu ảnh gốc và mở hộp thoại cắt — KHÔNG gọi API upload/OCR cho tới khi nhấn Enter / Xác nhận
    setOriginalFiles((prev) => ({ ...prev, [fieldName]: file }));
    setCropSession({ open: true, field: fieldName });
  }

  // ─── Xóa ảnh đã chọn ────────────────────────────────────────────────────────
  function handleImageClear(
    fieldName: "portrait_image_url" | "front_image_url" | "back_image_url"
  ) {
    const currentPreview = previewUrls[fieldName];
    if (currentPreview && currentPreview.startsWith("blob:")) {
      URL.revokeObjectURL(currentPreview);
    }
    setPreviewUrls((prev) => {
      const next = { ...prev };
      delete next[fieldName];
      return next;
    });
    setPendingFiles((prev) => {
      const next = { ...prev };
      delete next[fieldName];
      return next;
    });
    setOriginalFiles((prev) => {
      const next = { ...prev };
      delete next[fieldName];
      return next;
    });
    setValue(fieldName, "", { shouldValidate: true });

    if (fieldName === "portrait_image_url") {
      setPortraitRejectionError(null);
      setIsPortraitValidated(false);
      setSubmitError(null);
    } else {
      setCccdSoftWarnings((prev) => ({ ...prev, [fieldName]: null }));
    }
  }

  // ─── Form submit handler: upload ảnh lên Cloudinary + kiểm định + lưu ──────
  async function handleFormSubmit(data: CandidateDocumentFormValues) {
    setSubmitError(null);
    setIsSaving(true);

    try {
      // 0. Đồng bộ lưu/tạo Mục 1 (Thông tin cá nhân + tài khoản nếu Khách) trước khi tải ảnh Cloudinary
      let effectiveToken = token;
      if (onEnsureAuthAndProfile) {
        setSubmitStage("Đang lưu thông tin cá nhân...");
        effectiveToken = await onEnsureAuthAndProfile();
      }

      // 1. Kiểm tra xem có file nào đang chờ tải lên Cloudinary không
      const hasFilesToUpload = Boolean(
        pendingFiles.portrait_image_url ||
        pendingFiles.front_image_url ||
        pendingFiles.back_image_url ||
        pendingGuardianFiles.front_image_url ||
        pendingGuardianFiles.back_image_url ||
        pendingGuardianFiles.authorization_doc_url
      );

      let signature = signatureRef.current;
      if (hasFilesToUpload && !signature) {
        setSubmitStage("Đang khởi tạo kết nối lưu trữ ảnh...");
        const response = await fetch(
          `${apiBaseUrl}/api/v1/me/candidate-profile/upload-signature`,
          { headers: { Authorization: `Bearer ${effectiveToken}` } }
        );
        if (!response.ok) throw new Error("Không thể lấy chữ ký upload lên máy chủ.");
        const result = (await response.json()) as { data: CloudinarySignatureDTO };
        signature = result.data;
        signatureRef.current = signature;
      }

      const finalData: CandidateDocumentFormValues = { ...data };

      // 2. Upload ảnh mặt trước CCCD nếu có file mới
      if (pendingFiles.front_image_url && signature) {
        setUploading((prev) => ({ ...prev, front_image_url: true }));
        setSubmitStage("Đang tải ảnh CCCD mặt trước lên Cloudinary...");
        const frontUrl = await uploadToCloudinary(pendingFiles.front_image_url, signature);
        finalData.front_image_url = frontUrl;
        setValue("front_image_url", frontUrl);
        setUploading((prev) => ({ ...prev, front_image_url: false }));
      }

      // 3. Upload ảnh mặt sau CCCD nếu có file mới
      if (pendingFiles.back_image_url && signature) {
        setUploading((prev) => ({ ...prev, back_image_url: true }));
        setSubmitStage("Đang tải ảnh CCCD mặt sau lên Cloudinary...");
        const backUrl = await uploadToCloudinary(pendingFiles.back_image_url, signature);
        finalData.back_image_url = backUrl;
        setValue("back_image_url", backUrl);
        setUploading((prev) => ({ ...prev, back_image_url: false }));
      }

      // 4. Upload ảnh chân dung và tiền kiểm định AI Vision theo API 3.7
      if (pendingFiles.portrait_image_url && signature) {
        setUploading((prev) => ({ ...prev, portrait_image_url: true }));
        setUploadingStage("Đang tải ảnh chân dung lên Cloudinary...");
        setSubmitStage("Đang tải ảnh chân dung lên Cloudinary...");

        const uploadedPortraitUrl = await uploadToCloudinary(
          pendingFiles.portrait_image_url,
          signature
        );

        setUploadingStage("AI đang kiểm định ảnh 3×4...");
        setSubmitStage("AI đang kiểm định ảnh 3×4 (nền trắng, không kính)...");

        const valData = onValidatePortrait
          ? await onValidatePortrait(uploadedPortraitUrl)
          : await (async () => {
            const valRes = await fetch(
              `${apiBaseUrl}/api/v1/me/candidate-profile/validate-portrait`,
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ portrait_image_url: uploadedPortraitUrl }),
              }
            );
            const valJson = await valRes.json().catch(() => null);
            if (!valRes.ok || !valJson?.data) {
              throw new Error(valJson?.msg || "Không thể kiểm tra ảnh chân dung qua AI.");
            }
            return valJson.data as ValidatePortraitResponseDTO;
          })();

        if (!valData.valid) {
          // Xóa preview/file đã cắt bị từ chối nhưng GIỮ NGUYÊN originalPortraitFile để thí sinh cắt lại ngay
          clearRejectedCroppedPortraitOnly();

          const reason =
            valData.rejection_reason ||
            (valData.reasons && valData.reasons.length > 0
              ? `Ảnh chân dung không hợp lệ: ${valData.reasons.join(" ")}`
              : "Ảnh không đáp ứng tiêu chuẩn thi HSK (phải phông nền trắng, không đeo kính, rõ nét).");

          setPortraitRejectionError(reason);
          setSubmitError(reason);
          toast.add({
            type: "error",
            title: "Ảnh chân dung không hợp lệ",
            description: reason,
          });

          // Dừng ngay, không tiếp tục gửi lên backend lưu
          return;
        }

        // Hợp lệ: Cập nhật URL Cloudinary vào payload và form
        finalData.portrait_image_url = uploadedPortraitUrl;
        setValue("portrait_image_url", uploadedPortraitUrl);
        setIsPortraitValidated(true);
        setUploading((prev) => ({ ...prev, portrait_image_url: false }));
      }

      // 4b. Upload ảnh giấy tờ Người giám hộ nếu đang nộp Giấy khai sinh (< 14 tuổi)
      if (finalData.doc_type === "birth_certificate" && signature) {
        const nextGuardian = { ...(finalData.guardian ?? {}) };
        if (pendingGuardianFiles.front_image_url) {
          setUploading((prev) => ({ ...prev, guardian_front: true }));
          setSubmitStage("Đang tải ảnh mặt trước CCCD Người giám hộ...");
          const url = await uploadToCloudinary(pendingGuardianFiles.front_image_url, signature);
          nextGuardian.front_image_url = url;
          setValue("guardian.front_image_url", url);
          setUploading((prev) => ({ ...prev, guardian_front: false }));
        }
        if (pendingGuardianFiles.back_image_url) {
          setUploading((prev) => ({ ...prev, guardian_back: true }));
          setSubmitStage("Đang tải ảnh mặt sau CCCD Người giám hộ...");
          const url = await uploadToCloudinary(pendingGuardianFiles.back_image_url, signature);
          nextGuardian.back_image_url = url;
          setValue("guardian.back_image_url", url);
          setUploading((prev) => ({ ...prev, guardian_back: false }));
        }
        if (pendingGuardianFiles.authorization_doc_url) {
          setUploading((prev) => ({ ...prev, guardian_auth: true }));
          setSubmitStage("Đang tải Giấy xác nhận giám hộ / ủy quyền...");
          const url = await uploadToCloudinary(pendingGuardianFiles.authorization_doc_url, signature);
          nextGuardian.authorization_doc_url = url;
          setValue("guardian.authorization_doc_url", url);
          setUploading((prev) => ({ ...prev, guardian_auth: false }));
        }
        finalData.guardian = nextGuardian;
      }

      // 5. Gửi dữ liệu giấy tờ lên Backend (POST /api/v1/me/candidate-profile/documents)
      setSubmitStage("Đang lưu thông tin giấy tờ tùy thân...");
      await onSubmit(finalData, effectiveToken);

      // Thu dọn pending files và blob URLs sau khi lưu thành công
      Object.values(previewUrlsRef.current).forEach((url) => {
        if (url && url.startsWith("blob:")) {
          URL.revokeObjectURL(url);
        }
      });
      Object.values(guardianPreviewUrls).forEach((url) => {
        if (url && url.startsWith("blob:")) {
          URL.revokeObjectURL(url);
        }
      });
      setPendingFiles({});
      setPreviewUrls({});
      setPendingGuardianFiles({});
      setGuardianPreviewUrls({});
      setOriginalFiles({});
      setPortraitRejectionError(null);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Đã có lỗi xảy ra khi lưu giấy tờ.";
      setSubmitError(message);
    } finally {
      setIsSaving(false);
      setSubmitStage(undefined);
      setUploading({});
      setUploadingStage(undefined);
    }
  }

  const provinceOptions: ComboboxOption[] = React.useMemo(
    () => provinces.map((p) => ({ value: String(p.id), label: p.name })),
    [provinces]
  );

  const wardOptions: ComboboxOption[] = React.useMemo(
    () => wards.map((w) => ({ value: String(w.id), label: w.name })),
    [wards]
  );

  return (
    <Card className={disabled ? "pointer-events-none opacity-50" : ""}>
      <CardHeader>
        <CardTitle>2. Giấy tờ tùy thân</CardTitle>
        <CardDescription>
          Tải lên ảnh CCCD và ảnh chân dung 3×4 cm để hoàn thiện hồ sơ đăng ký thi HSK.
        </CardDescription>
      </CardHeader>

      {/* ── Thông báo trạng thái kiểm định hồ sơ hiện tại ──────────────────── */}
      {submitError ? (
        <div className="mx-6 mb-5 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive flex items-start gap-3">
          <AlertCircle className="size-4 shrink-0 mt-0.5 text-destructive" />
          <div className="space-y-2 flex-1 min-w-0">
            {/* Chỉ gắn tiêu đề "ảnh chân dung" khi lỗi đến từ kiểm định AI;
                lỗi lưu hồ sơ (vd: chưa có hồ sơ thí sinh) phải hiển thị đúng bản chất. */}
            <p className="font-semibold text-sm">
              {portraitRejectionError
                ? "Ảnh chân dung không đạt yêu cầu kiểm định"
                : "Không thể lưu giấy tờ tùy thân"}
            </p>
            <p className="leading-relaxed text-destructive/90">{submitError}</p>
            {portraitRejectionError && originalFiles.portrait_image_url ? (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setCropSession({ open: true, field: "portrait_image_url" })
                  }
                  className="rounded-full cursor-pointer h-7 text-xs bg-background text-foreground hover:bg-muted"
                >
                  <Crop className="size-3.5 mr-1" />
                  Chỉnh sửa khung hình
                </Button>
                <span className="text-[11px] text-muted-foreground">
                  hoặc chọn ảnh chân dung mới (nền trắng, không đeo kính) ở khung bên dưới.
                </span>
              </div>
            ) : portraitRejectionError ? (
              <p className="text-[11px] text-muted-foreground mt-1">
                Vui lòng xem kỹ ảnh mẫu đạt chuẩn bên dưới, chọn ảnh chân dung khác (nền trắng, không đeo kính) để hệ thống kiểm tra lại.
              </p>
            ) : null}
          </div>
        </div>
      ) : document?.verification_status?.toLowerCase() === "rejected" ? (
        <div className="mx-6 mb-5 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive flex items-start gap-3">
          <AlertCircle className="size-4 shrink-0 mt-0.5 text-destructive" />
          <div className="space-y-1 flex-1">
            <p className="font-semibold text-sm">Ảnh chân dung / Giấy tờ hiện tại chưa đạt chuẩn</p>
            <p className="leading-relaxed text-destructive/90">
              {document.rejection_reason || (document as any).reject_reason || "Ảnh chân dung hoặc giấy tờ tùy thân chưa đáp ứng yêu cầu của hệ thống."}
            </p>
            <p className="text-[11px] text-muted-foreground mt-1">
              Vui lòng tải lại ảnh chân dung đạt chuẩn (nền trắng, không đeo kính) hoặc quét lại CCCD theo hướng dẫn bên dưới và bấm &quot;Lưu giấy tờ&quot; để xác thực lại.
            </p>
          </div>
        </div>
      ) : document?.verification_status === "verified" ||
        document?.verification_status === "pending" ? (
        <div className="mx-6 mb-5 rounded-xl border border-primary/20 bg-primary/5 p-3.5 text-xs flex items-start sm:items-center gap-3">
          <div className="size-8 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <ShieldCheck className="size-4" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold text-sm text-foreground">
              Giấy tờ &amp; ảnh chân dung đã được cập nhật
            </p>
            <p className="text-muted-foreground text-[11px] leading-relaxed break-words">
              Thông tin giấy tờ của bạn đã được lưu thành công. Bạn vẫn có thể tải lại ảnh mới nếu cần cập nhật.
            </p>
          </div>
        </div>
      ) : null}

      {/* ── Quy chuẩn & Demo ảnh chân dung đối sánh (Side-by-Side UI/UX) ─────── */}
      <div className="mx-6 mb-6 rounded-2xl border border-border bg-muted/20 p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/60 pb-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="size-8 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Camera className="size-4" />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-foreground">
                Quy chuẩn ảnh thẻ chân dung (3×4 cm)
              </h4>
              <p className="text-xs text-muted-foreground">
                Hệ thống tự động kiểm tra ảnh ngay khi bạn tải lên, ảnh đạt chuẩn sẽ được lưu ngay.
              </p>
            </div>
          </div>
          <Badge
            variant="outline"
            className="self-start sm:self-auto rounded-full text-[11px] font-normal border-primary/20 text-primary bg-primary/5"
          >
            Kiểm tra tự động
          </Badge>
        </div>

        {/* Demo comparative cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 1: Hợp lệ */}
          <div className="rounded-xl border border-primary/25 bg-primary/5 p-3.5 sm:p-4 flex flex-col sm:flex-row items-center sm:items-start gap-3.5 sm:gap-4 transition-all">
            <div className="relative shrink-0 overflow-hidden rounded-xl border-2 border-primary/30 shadow-xs aspect-[3/4] w-24 sm:w-28 bg-background">
              <img
                src="/avata_hople.jpg"
                alt="Ảnh chân dung mẫu hợp lệ"
                className="h-full w-full object-cover"
              />
              <div className="absolute top-1.5 right-1.5">
                <Badge className="rounded-full bg-primary text-primary-foreground text-[10px] px-1.5 py-0 font-medium shadow-xs gap-0.5">
                  <CheckCircle2 className="size-2.5" /> Chuẩn
                </Badge>
              </div>
            </div>
            <div className="flex-1 space-y-2 text-center sm:text-left min-w-0">
              <div className="flex items-center justify-center sm:justify-start gap-1.5">
                <Badge className="rounded-full bg-primary text-primary-foreground text-xs font-semibold px-2.5 py-0.5 gap-1">
                  <CheckCircle2 className="size-3" />
                  Hợp lệ
                </Badge>
                <span className="text-xs font-medium text-foreground">Tiêu chuẩn bắt buộc</span>
              </div>
              <ul className="space-y-1.5 text-xs text-muted-foreground">
                <li className="flex items-start gap-1.5">
                  <Check className="size-3.5 text-primary shrink-0 mt-0.5" />
                  <span>Phông nền trắng trơn, đồng màu, độ tương phản tốt</span>
                </li>
                <li className="flex items-start gap-1.5">
                  <Check className="size-3.5 text-primary shrink-0 mt-0.5" />
                  <span>Không đeo kính (kể cả kính cận), không đội mũ, không che mặt</span>
                </li>
                <li className="flex items-start gap-1.5">
                  <Check className="size-3.5 text-primary shrink-0 mt-0.5" />
                  <span>Mặt nhìn thẳng, đầu ngay ngắn, rõ nét, đủ ánh sáng</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Card 2: Không hợp lệ */}
          <div className="rounded-xl border border-destructive/25 bg-destructive/5 p-3.5 sm:p-4 flex flex-col sm:flex-row items-center sm:items-start gap-3.5 sm:gap-4 transition-all">
            <div className="relative shrink-0 overflow-hidden rounded-xl border-2 border-destructive/30 shadow-xs aspect-[3/4] w-24 sm:w-28 bg-background">
              <img
                src="/avata_kohople.jpg"
                alt="Ảnh chân dung mẫu không hợp lệ"
                className="h-full w-full object-cover"
              />
              <div className="absolute top-1.5 right-1.5">
                <Badge variant="destructive" className="rounded-full text-[10px] px-1.5 py-0 font-medium shadow-xs gap-0.5">
                  <XCircle className="size-2.5" /> Sai
                </Badge>
              </div>
            </div>
            <div className="flex-1 space-y-2 text-center sm:text-left min-w-0">
              <div className="flex items-center justify-center sm:justify-start gap-1.5">
                <Badge variant="destructive" className="rounded-full text-xs font-semibold px-2.5 py-0.5 gap-1">
                  <XCircle className="size-3" />
                  Không hợp lệ
                </Badge>
                <span className="text-xs font-medium text-foreground">Hệ thống sẽ từ chối</span>
              </div>
              <ul className="space-y-1.5 text-xs text-muted-foreground">
                <li className="flex items-start gap-1.5">
                  <X className="size-3.5 text-destructive shrink-0 mt-0.5" />
                  <span>Nền màu (xanh, đỏ, xám), phong cảnh, ảnh đời thường</span>
                </li>
                <li className="flex items-start gap-1.5">
                  <X className="size-3.5 text-destructive shrink-0 mt-0.5" />
                  <span>Đeo kính mắt, kính râm, tóc hoặc phụ kiện che mặt</span>
                </li>
                <li className="flex items-start gap-1.5">
                  <X className="size-3.5 text-destructive shrink-0 mt-0.5" />
                  <span>Ảnh selfie, nghiêng đầu quá 20°, bị mờ hoặc thiếu sáng</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      <CardContent>
        <form onSubmit={handleSubmit(handleFormSubmit)}>
          {/* ── Document info fields ──────────────────────────────────────── */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
            {/* Loại giấy tờ */}
            <div className="flex flex-col gap-1.5">
              <Label>
                Loại giấy tờ <span className="text-destructive">*</span>
              </Label>
              <Controller
                name="doc_type"
                control={control}
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={(val) => {
                      userSelectedDocTypeRef.current = true;
                      field.onChange(val);
                    }}
                    items={availableDocTypeOptions}
                  >
                    <SelectTrigger
                      className="w-full cursor-pointer"
                      aria-invalid={!!errors.doc_type}
                    >
                      <SelectValue placeholder="Chọn loại giấy tờ">
                        {(val) =>
                          val ? DOC_TYPE_LABEL_MAP[String(val)] ?? String(val) : "Chọn loại giấy tờ"
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {availableDocTypeOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              {errors.doc_type && (
                <p className="text-xs text-destructive">
                  {errors.doc_type.message}
                </p>
              )}
            </div>

            {/* Số giấy tờ */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="doc_number">
                {activeDocType === "birth_certificate"
                  ? "Số định danh cá nhân (12 số)"
                  : "Số giấy tờ"}{" "}
                <span className="text-destructive">*</span>
              </Label>
              <Input
                id="doc_number"
                placeholder={
                  activeDocType === "birth_certificate"
                    ? "040214001234"
                    : "012345678901"
                }
                aria-invalid={!!errors.doc_number}
                {...register("doc_number")}
              />
              {errors.doc_number && (
                <p className="text-xs text-destructive">
                  {errors.doc_number.message}
                </p>
              )}
            </div>

            {/* Ngày cấp */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="issue_date">
                Ngày cấp <span className="text-destructive">*</span>
              </Label>
              <Input
                id="issue_date"
                type="date"
                aria-invalid={!!errors.issue_date}
                {...register("issue_date")}
              />
              {errors.issue_date && (
                <p className="text-xs text-destructive">
                  {errors.issue_date.message}
                </p>
              )}
            </div>

            {/* Nơi cấp — full width on tablet */}
            <div className="flex flex-col gap-1.5 md:col-span-2 lg:col-span-3">
              <Label htmlFor="issue_place">
                Nơi cấp <span className="text-destructive">*</span>
              </Label>
              <Input
                id="issue_place"
                placeholder="Cục Cảnh sát QLHC về TTXH"
                aria-invalid={!!errors.issue_place}
                {...register("issue_place")}
              />
              {errors.issue_place && (
                <p className="text-xs text-destructive">
                  {errors.issue_place.message}
                </p>
              )}
            </div>
          </div>

          {/* ── Image upload zones ────────────────────────────────────────── */}
          <div className="mt-6">
            <p className="mb-3 text-sm font-medium text-foreground">
              Ảnh giấy tờ & chân dung{" "}
              <span className="text-destructive">*</span>
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 items-start">
              <ImageDropzone
                label="Ảnh chân dung (3×4 cm)"
                value={previewUrls.portrait_image_url || portraitUrl || undefined}
                onFileSelect={(file) =>
                  handleFileSelect(file, "portrait_image_url")
                }
                onClear={() =>
                  handleImageClear("portrait_image_url")
                }
                uploading={uploading.portrait_image_url}
                uploadingText={uploading.portrait_image_url ? uploadingStage : undefined}
                isValidated={isPortraitValidated && Boolean(previewUrls.portrait_image_url || portraitUrl)}
                disabled={disabled || isSaving}
                accept={IMAGE_ACCEPT_JPG_PNG}
                validateFile={validatePortraitQuickCheck}
                canRecrop={Boolean(originalFiles.portrait_image_url)}
                onRecrop={() =>
                  setCropSession({ open: true, field: "portrait_image_url" })
                }
                error={
                  errors.portrait_image_url?.message ||
                  portraitRejectionError ||
                  (submitError &&
                    (submitError.toLowerCase().includes("chân dung") ||
                      submitError.toLowerCase().includes("ảnh") ||
                      submitError.toLowerCase().includes("khuôn mặt") ||
                      submitError.toLowerCase().includes("kính") ||
                      submitError.toLowerCase().includes("nền"))
                    ? submitError
                    : undefined)
                }
                aspectRatio="portrait"
              />
              <ImageDropzone
                label={
                  activeDocType === "birth_certificate"
                    ? "Ảnh Giấy khai sinh / Định danh"
                    : "Ảnh mặt trước CCCD"
                }
                value={previewUrls.front_image_url || frontUrl || undefined}
                onFileSelect={(file) =>
                  handleFileSelect(file, "front_image_url")
                }
                onClear={() =>
                  handleImageClear("front_image_url")
                }
                uploading={
                  uploading.front_image_url ||
                  (activeDocType !== "birth_certificate" && isOcrScanningFront)
                }
                uploadingText={
                  activeDocType !== "birth_certificate" && isOcrScanningFront
                    ? `Đang quét tự động CCCD/CMND (${ocrProgress}%)...`
                    : activeDocType === "birth_certificate"
                      ? "Đang tải ảnh Giấy khai sinh lên Cloudinary..."
                      : "Đang tải ảnh CCCD lên Cloudinary..."
                }
                disabled={disabled || isSaving}
                error={errors.front_image_url?.message}
                softWarning={
                  activeDocType === "birth_certificate"
                    ? undefined
                    : cccdSoftWarnings.front_image_url
                }
                accept={IMAGE_ACCEPT_JPG_PNG}
                validateFile={validateIdCardQuickCheck}
                showIdCardGuideFrame={activeDocType !== "birth_certificate"}
                canRecrop={Boolean(originalFiles.front_image_url)}
                onRecrop={() =>
                  setCropSession({ open: true, field: "front_image_url" })
                }
                onForceRescan={
                  activeDocType !== "birth_certificate" &&
                    (pendingFiles.front_image_url || originalFiles.front_image_url)
                    ? () => handleForceRescanCccd("front_image_url")
                    : undefined
                }
                onRotate90={() => void handleRotateCccdImage("front_image_url")}
                isRotating={Boolean(rotatingCccd.front_image_url)}
                aspectRatio="id_card"
              />
              {activeDocType !== "birth_certificate" && (
                <ImageDropzone
                  label="Ảnh mặt sau CCCD"
                  value={previewUrls.back_image_url || backUrl || undefined}
                  onFileSelect={(file) =>
                    handleFileSelect(file, "back_image_url")
                  }
                  onClear={() =>
                    handleImageClear("back_image_url")
                  }
                  uploading={uploading.back_image_url || isOcrScanningBack}
                  uploadingText={
                    isOcrScanningBack
                      ? `Đang quét tự động mặt sau CCCD (${backOcrProgress}%)...`
                      : "Đang tải ảnh CCCD lên Cloudinary..."
                  }
                  disabled={disabled || isSaving}
                  error={errors.back_image_url?.message}
                  softWarning={cccdSoftWarnings.back_image_url}
                  accept={IMAGE_ACCEPT_JPG_PNG}
                  validateFile={validateIdCardQuickCheck}
                  showIdCardGuideFrame={true}
                  canRecrop={Boolean(originalFiles.back_image_url)}
                  onRecrop={() =>
                    setCropSession({ open: true, field: "back_image_url" })
                  }
                  onForceRescan={
                    pendingFiles.back_image_url || originalFiles.back_image_url
                      ? () => handleForceRescanCccd("back_image_url")
                      : undefined
                  }
                  onRotate90={() => void handleRotateCccdImage("back_image_url")}
                  isRotating={Boolean(rotatingCccd.back_image_url)}
                  aspectRatio="id_card"
                />
              )}
            </div>
          </div>

          {/* ── Guardian section (Bắt buộc khi < 14 tuổi chọn birth_certificate) ── */}
          {activeDocType === "birth_certificate" && (
            <div className="mt-6 rounded-xl border border-primary/30 bg-primary/5 p-4 sm:p-5 space-y-4">
              <div className="flex items-start gap-2.5">
                <Users className="size-5 shrink-0 mt-0.5 text-primary" />
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-semibold text-foreground">
                      Thông tin & Giấy tờ Người giám hộ (Bắt buộc với thí sinh dưới 14 tuổi)
                    </h4>
                    <Badge variant="outline" className="text-[10px]">
                      Điều 19 Luật Căn cước 2023
                    </Badge>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="guardian_full_name">
                    Họ và tên Người giám hộ <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="guardian_full_name"
                    placeholder="Nguyễn Văn B"
                    aria-invalid={!!errors.guardian?.full_name}
                    {...register("guardian.full_name")}
                  />
                  {errors.guardian?.full_name && (
                    <p className="text-xs text-destructive">
                      {errors.guardian.full_name.message}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label>
                    Quan hệ với thí sinh <span className="text-destructive">*</span>
                  </Label>
                  <Controller
                    name="guardian.relationship"
                    control={control}
                    render={({ field }) => (
                      <Select
                        value={field.value ?? ""}
                        onValueChange={field.onChange}
                        items={GUARDIAN_RELATIONSHIP_OPTIONS}
                      >
                        <SelectTrigger
                          className="w-full cursor-pointer"
                          aria-invalid={!!errors.guardian?.relationship}
                        >
                          <SelectValue placeholder="Chọn quan hệ">
                            {(val) =>
                              val
                                ? GUARDIAN_RELATIONSHIP_LABEL_MAP[String(val)] ??
                                String(val)
                                : "Chọn quan hệ"
                            }
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {GUARDIAN_RELATIONSHIP_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                  {errors.guardian?.relationship && (
                    <p className="text-xs text-destructive">
                      {errors.guardian.relationship.message}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="guardian_id_number">
                    Số CCCD/CMND Người giám hộ <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="guardian_id_number"
                    inputMode="numeric"
                    maxLength={12}
                    placeholder="040085001234"
                    aria-invalid={!!errors.guardian?.id_number}
                    {...register("guardian.id_number")}
                  />
                  {errors.guardian?.id_number && (
                    <p className="text-xs text-destructive">
                      {errors.guardian.id_number.message}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="guardian_phone">
                    Số điện thoại Người giám hộ <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="guardian_phone"
                    type="tel"
                    placeholder="0912345678"
                    aria-invalid={!!errors.guardian?.phone}
                    {...register("guardian.phone")}
                  />
                  {errors.guardian?.phone && (
                    <p className="text-xs text-destructive">
                      {errors.guardian.phone.message}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5 md:col-span-2">
                  <Label htmlFor="guardian_email">
                    Email Người giám hộ (tùy chọn)
                  </Label>
                  <Input
                    id="guardian_email"
                    type="email"
                    placeholder="phuhuynh@example.com"
                    aria-invalid={!!errors.guardian?.email}
                    {...register("guardian.email")}
                  />
                  {errors.guardian?.email && (
                    <p className="text-xs text-destructive">
                      {errors.guardian.email.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 items-start pt-2">
                <ImageDropzone
                  label="CCCD Người giám hộ (Mặt trước) *"
                  value={guardianPreviewUrls.front_image_url || guardianFrontUrl || undefined}
                  onFileSelect={(file) =>
                    handleGuardianFileSelect(file, "front_image_url")
                  }
                  onClear={() => handleGuardianImageClear("front_image_url")}
                  uploading={uploading.guardian_front}
                  uploadingText="Đang tải mặt trước CCCD Người giám hộ..."
                  disabled={disabled || isSaving}
                  error={errors.guardian?.front_image_url?.message}
                  accept={IMAGE_ACCEPT_JPG_PNG}
                  validateFile={validateIdCardQuickCheck}
                  aspectRatio="id_card"
                />
                <ImageDropzone
                  label="CCCD Người giám hộ (Mặt sau) *"
                  value={guardianPreviewUrls.back_image_url || guardianBackUrl || undefined}
                  onFileSelect={(file) =>
                    handleGuardianFileSelect(file, "back_image_url")
                  }
                  onClear={() => handleGuardianImageClear("back_image_url")}
                  uploading={uploading.guardian_back}
                  uploadingText="Đang tải mặt sau CCCD Người giám hộ..."
                  disabled={disabled || isSaving}
                  error={errors.guardian?.back_image_url?.message}
                  accept={IMAGE_ACCEPT_JPG_PNG}
                  validateFile={validateIdCardQuickCheck}
                  aspectRatio="id_card"
                />
                {guardianRelationship === "legal_guardian" && (
                  <ImageDropzone
                    label="Giấy xác nhận giám hộ / ủy quyền *"
                    value={
                      guardianPreviewUrls.authorization_doc_url ||
                      guardianAuthDocUrl ||
                      undefined
                    }
                    onFileSelect={(file) =>
                      handleGuardianFileSelect(file, "authorization_doc_url")
                    }
                    onClear={() =>
                      handleGuardianImageClear("authorization_doc_url")
                    }
                    uploading={uploading.guardian_auth}
                    uploadingText="Đang tải giấy tờ giám hộ..."
                    disabled={disabled || isSaving}
                    error={errors.guardian?.authorization_doc_url?.message}
                    accept={IMAGE_ACCEPT_JPG_PNG}
                    validateFile={validateIdCardQuickCheck}
                    aspectRatio="id_card"
                  />
                )}
              </div>
            </div>
          )}

          {/* ── Address fields ────────────────────────────────────────────── */}
          <div className="mt-6">
            <p className="mb-3 text-sm font-medium text-foreground">
              Địa chỉ thường trú
            </p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
              {/* Tỉnh/TP */}
              <div className="flex flex-col gap-1.5">
                <Label>Tỉnh / Thành phố</Label>
                <FormCombobox
                  options={provinceOptions}
                  value={selectedProvinceId}
                  onValueChange={(val) => {
                    pendingOcrWardRef.current = null;
                    setSelectedProvinceId(val);
                    setValue("ward_id", undefined);
                  }}
                  placeholder="Chọn tỉnh/thành phố"
                  searchPlaceholder="Tìm tỉnh/thành phố..."
                  emptyMessage="Không tìm thấy tỉnh/thành phố."
                  disabled={disabled}
                />
              </div>

              {/* Xã/Phường */}
              <div className="flex flex-col gap-1.5">
                <Label>Xã / Phường</Label>
                <Controller
                  name="ward_id"
                  control={control}
                  render={({ field }) => (
                    <FormCombobox
                      options={wardOptions}
                      value={field.value ? String(field.value) : ""}
                      onValueChange={(val) =>
                        field.onChange(val ? Number(val) : undefined)
                      }
                      placeholder={
                        !selectedProvinceId
                          ? "Chọn tỉnh/thành trước"
                          : loadingWards
                            ? "Đang tải..."
                            : "Chọn xã/phường"
                      }
                      searchPlaceholder="Tìm xã/phường..."
                      emptyMessage={
                        loadingWards
                          ? "Đang tải danh sách..."
                          : "Không tìm thấy xã/phường."
                      }
                      disabled={disabled || !selectedProvinceId || loadingWards}
                      aria-invalid={!!errors.ward_id}
                    />
                  )}
                />
                {errors.ward_id && (
                  <p className="text-xs text-destructive">
                    {errors.ward_id.message}
                  </p>
                )}
              </div>

              {/* Địa chỉ chi tiết */}
              <div className="flex flex-col gap-1.5 lg:col-span-1 md:col-span-2">
                <Label htmlFor="address_detail">Địa chỉ chi tiết</Label>
                <Input
                  id="address_detail"
                  placeholder="Số nhà, đường, tổ/xóm..."
                  {...register("address_detail")}
                />
                {errors.address_detail && (
                  <p className="text-xs text-destructive">
                    {errors.address_detail.message}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Submit button */}
          <div className="mt-6 flex justify-end">
            <Button
              type="submit"
              size="lg"
              disabled={isSubmitting || isSaving || disabled}
              className="rounded-full cursor-pointer hover:bg-primary/90"
            >
              {isSubmitting || isSaving ? (
                <Loader2
                  className="animate-spin"
                  data-icon="inline-start"
                  aria-hidden="true"
                />
              ) : (
                <Save data-icon="inline-start" aria-hidden="true" />
              )}
              {submitStage || "Lưu hồ sơ"}
            </Button>
          </div>
        </form>
      </CardContent>

      {/* Hộp thoại cắt Pre-OCR hợp nhất cho Chân dung 3×4 (0.75) & CCCD Mặt trước/sau (1.586) */}
      <ImageCropDialog
        open={cropSession.open}
        onOpenChange={(nextOpen) =>
          setCropSession((prev) => ({
            open: nextOpen,
            field: nextOpen ? prev.field : null,
          }))
        }
        mode={
          (cropSession.field === "front_image_url"
            ? "cccd_front"
            : cropSession.field === "back_image_url"
              ? "cccd_back"
              : "portrait") as CropDialogMode
        }
        sourceFile={
          cropSession.field ? (originalFiles[cropSession.field] ?? null) : null
        }
        onConfirm={(croppedFile) => {
          const activeField = cropSession.field;
          if (!activeField) return;
          if (activeField === "portrait_image_url") {
            void handlePortraitCropConfirm(croppedFile);
          } else {
            const sourceFileSnapshot = originalFiles[activeField];
            void handleCccdCropConfirm(croppedFile, activeField, {
              sourceFileOverride: sourceFileSnapshot,
            });
          }
        }}
      />
    </Card>
  );
});
