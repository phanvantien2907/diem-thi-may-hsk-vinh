import * as React from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Users } from "lucide-react";

import {
  candidateProfileSchema,
  type CandidateProfileFormValues,
} from "~/lib/schemas/candidate";
import type { CandidateResponseDTO } from "~/types/candidate";

import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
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
import { FormCombobox } from "~/components/ui/form-combobox";
import { ETHNICITIES } from "~/lib/constants/ethnicities";
import {
  CHINESE_STUDY_DURATION_LABEL_MAP,
  CHINESE_STUDY_DURATION_OPTIONS,
  normalizeChineseStudyYearsToOptionValue,
  parseChineseStudyOptionValue,
} from "~/lib/constants/chinese-study-duration";
import {
  sanitizeOCREthnicity,
  sanitizeOCRReligion,
} from "~/hooks/useOCRScanner";
import { isUnder14OnDate } from "~/lib/age-policy";

// ─── Props ────────────────────────────────────────────────────────────────────
interface ProfileFormProps {
  /** Dữ liệu hồ sơ hiện có (null = chưa có hồ sơ, cần tạo mới) */
  profile: CandidateResponseDTO | null;
  /** Số CCCD / Căn cước mặc định (nếu đã có hoặc vừa quét OCR) */
  defaultCccd?: string;
  /** Họ tên lấy từ thông tin đăng nhập/tài khoản (fallback khi profile chưa có) */
  defaultFullName?: string;
  /** Ngày sinh lấy từ thông tin đăng nhập/tài khoản hoặc CCCD (fallback khi profile chưa có) */
  defaultDob?: string;
  /** Giới tính suy luận từ CCCD (fallback khi profile chưa có) */
  defaultGender?: "male" | "female";
  /** Chế độ Guest-First: chưa đăng nhập, khi bấm "Tạo hồ sơ" sẽ tạo tài khoản + hồ sơ cùng lúc */
  isGuest?: boolean;
  /** Callback khi submit form thành công */
  onSubmit: (data: CandidateProfileFormValues, isNew: boolean) => Promise<void>;
  /**
   * Đồng bộ giá trị đang nhập ra ngoài (dùng để tự tạo hồ sơ khi thí sinh
   * bấm "Lưu giấy tờ" trước khi bấm "Tạo hồ sơ" ở Mục 1).
   */
  onDraftChange?: (values: CandidateProfileFormValues) => void;
  /** Vô hiệu hóa submit (chế độ xem trước admin) */
  disabled?: boolean;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function formatDateForInput(isoDate: string | null | undefined): string {
  if (!isoDate) return "";
  // Handle both "2000-05-15" and "2000-05-15T00:00:00Z" formats
  return isoDate.slice(0, 10);
}

const GENDER_OPTIONS = [
  { value: "male", label: "Nam" },
  { value: "female", label: "Nữ" },
  { value: "other", label: "Khác" },
] as const;

const GENDER_LABEL_MAP: Record<string, string> = {
  male: "Nam",
  female: "Nữ",
  other: "Khác",
};

// ─── Component ────────────────────────────────────────────────────────────────
export const ProfileForm = React.memo(function ProfileForm({
  profile,
  defaultCccd = "",
  defaultFullName = "",
  defaultDob = "",
  defaultGender,
  isGuest = false,
  onSubmit,
  onDraftChange,
  disabled = false,
}: ProfileFormProps) {
  const isNew = profile === null;

  const initialFullName = profile?.full_name || defaultFullName;
  const initialDob = formatDateForInput(profile?.dob) || defaultDob;
  const initialGender = profile?.gender ?? defaultGender ?? undefined;

  const {
    register,
    handleSubmit,
    control,
    setValue,
    watch,
    getValues,
    reset,
    formState: { errors },
  } = useForm<CandidateProfileFormValues>({
    resolver: zodResolver(candidateProfileSchema),
    defaultValues: {
      cccd: defaultCccd,
      phone: "",
      email: "",
      password: "",
      full_name: initialFullName,
      full_name_cn: profile?.full_name_cn ?? "",
      dob: initialDob,
      gender: initialGender,
      ethnicity: profile?.ethnicity ?? "",
      religion: profile?.religion ?? "",
      nationality: profile?.nationality ?? "Việt Nam",
      chinese_study_years: profile?.chinese_study_years ?? undefined,
    },
  });

  // Lắng nghe sự kiện OCR Auto-Fill trực tiếp qua CustomEvent để cập nhật tức thì vào ô input mà không re-render toàn trang
  React.useEffect(() => {
    const handleOCRAutoFill = (evt: Event) => {
      const customEvt = evt as CustomEvent<{
        side?: "front" | "back";
        id_number?: string;
        full_name?: string;
        dob?: string;
        gender?: "male" | "female" | null;
        ethnicity?: string | null;
        religion?: string | null;
        nationality?: string | null;
      }>;
      const detail = customEvt.detail;
      if (!detail) return;
      if (detail.id_number) {
        setValue("cccd", detail.id_number.trim(), {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      }
      if (detail?.full_name) {
        setValue("full_name", detail.full_name.trim(), {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      }
      if (detail?.dob) {
        setValue("dob", detail.dob, {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      }
      if (detail?.gender === "male" || detail?.gender === "female") {
        setValue("gender", detail.gender, {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      } else if (detail?.side !== "back" && (detail?.gender == null || detail?.gender === "")) {
        // 9-digit CMND without gender on card: leave dropdown unselected for manual selection
        setValue("gender", "" as unknown as "male", {
          shouldValidate: false,
          shouldDirty: false,
        });
      }

      const normalizedEthnicity = sanitizeOCREthnicity(
        detail?.ethnicity,
        ETHNICITIES
      );
      if (normalizedEthnicity) {
        setValue("ethnicity", normalizedEthnicity, {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      } else if (detail?.side !== "back" && !(watch("ethnicity") || "").trim()) {
        setValue("ethnicity", "Kinh", {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      }

      const normalizedReligion = sanitizeOCRReligion(detail?.religion);
      if (normalizedReligion) {
        setValue("religion", normalizedReligion, {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      } else if (detail?.side !== "back" && !(watch("religion") || "").trim()) {
        setValue("religion", "Không", {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      }

      if (detail.nationality && detail.nationality.trim()) {
        setValue("nationality", detail.nationality.trim(), {
          shouldValidate: true,
          shouldDirty: true,
          shouldTouch: true,
        });
      }
    };
    window.addEventListener("hsk:ocr-autofill-profile", handleOCRAutoFill);
    return () => {
      window.removeEventListener("hsk:ocr-autofill-profile", handleOCRAutoFill);
    };
  }, [setValue, watch]);

  // Tự động đồng bộ khi dữ liệu profile hoặc thông tin tài khoản thay đổi
  React.useEffect(() => {
    if (profile) {
      reset({
        full_name: profile.full_name || defaultFullName,
        full_name_cn: profile.full_name_cn ?? "",
        dob: formatDateForInput(profile.dob) || defaultDob,
        gender: profile.gender ?? defaultGender ?? undefined,
        ethnicity: profile.ethnicity ?? "",
        religion: profile.religion ?? "",
        nationality: profile.nationality ?? "Việt Nam",
        chinese_study_years: profile.chinese_study_years ?? undefined,
      });
    } else {
      reset((prev) => ({
        ...prev,
        full_name: prev.full_name || defaultFullName,
        dob: prev.dob || defaultDob,
        gender: prev.gender ?? defaultGender ?? undefined,
      }));
    }
  }, [profile, defaultFullName, defaultDob, defaultGender, reset]);

  // Đẩy giá trị hiện tại ra component cha (không gây re-render form)
  React.useEffect(() => {
    if (!onDraftChange) return;
    onDraftChange(getValues() as CandidateProfileFormValues);
    const subscription = watch((values) => {
      onDraftChange(values as CandidateProfileFormValues);
    });
    return () => subscription.unsubscribe();
  }, [onDraftChange, getValues, watch]);

  const watchedDob = watch("dob");
  const watchedGender = watch("gender");
  const isUnder14Profile = React.useMemo(
    () => isUnder14OnDate(watchedDob),
    [watchedDob]
  );
  const isUnder14GuardianReady = isUnder14Profile && Boolean(watchedGender);

  async function handleFormSubmit(data: CandidateProfileFormValues) {
    await onSubmit(data, isNew);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>1. Thông tin cá nhân</CardTitle>
        <CardDescription>
          {isUnder14GuardianReady
            ? "Thí sinh dưới 14 tuổi (Điều 19 Luật Căn cước 2023) — vui lòng nhập thủ công thông tin thí sinh và hoàn tất mục Người giám hộ ở bên dưới."
            : isNew
              ? "Điền đầy đủ thông tin cá nhân để tạo hồ sơ thí sinh."
              : "Cập nhật thông tin cá nhân của bạn."}
        </CardDescription>
      </CardHeader>

      <CardContent>
        {isUnder14Profile && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-primary/30 bg-primary/5 p-3.5 text-xs text-foreground">
            <Users className="size-4 shrink-0 mt-0.5 text-primary" />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold">
                {isUnder14GuardianReady
                  ? "Đã tự động kích hoạt chế độ Thí sinh dưới 14 tuổi & Người giám hộ"
                  : "Phát hiện thí sinh dưới 14 tuổi — vui lòng chọn Giới tính để tự động mở biểu mẫu Người giám hộ"}
              </p>
              <p className="text-muted-foreground leading-relaxed break-words">
                Theo Điều 19 Luật Căn cước 2023, thí sinh dưới 14 tuổi chưa có thẻ CCCD sử dụng Số định danh cá nhân (12 số trên Giấy khai sinh) và nộp kèm thông tin Người giám hộ ở Mục 2. Toàn bộ thông tin mục này được nhập thủ công và chỉ tải ảnh lên (không dùng AI đọc tự động).
              </p>
            </div>
          </div>
        )}
        <form onSubmit={handleSubmit(handleFormSubmit)}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
            {/* Họ và tên — span 2 col on desktop (lg:grid-cols-3) so 8 fields form 3 full rows on lg and 4 full rows on md */}
            <div className="flex flex-col gap-1.5 lg:col-span-2">
              <Label htmlFor="full_name">
                Họ và tên <span className="text-destructive">*</span>
              </Label>
              <Input
                id="full_name"
                placeholder="Nguyễn Văn A"
                aria-invalid={!!errors.full_name}
                {...register("full_name")}
              />
              {errors.full_name && (
                <p className="text-xs text-destructive">
                  {errors.full_name.message}
                </p>
              )}
            </div>

            {/* Họ tên tiếng Trung */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="full_name_cn">Họ tên tiếng Trung</Label>
              <Input
                id="full_name_cn"
                placeholder="阮文A"
                lang="zh-CN"
                autoComplete="off"
                className="font-cjk text-base"
                {...register("full_name_cn")}
              />
              {errors.full_name_cn && (
                <p className="text-xs text-destructive">
                  {errors.full_name_cn.message}
                </p>
              )}
            </div>

            {/* Ngày sinh */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="dob">
                Ngày sinh <span className="text-destructive">*</span>
              </Label>
              <Input
                id="dob"
                type="date"
                aria-invalid={!!errors.dob}
                {...register("dob")}
              />
              {errors.dob && (
                <p className="text-xs text-destructive">
                  {errors.dob.message}
                </p>
              )}
            </div>

            {/* Giới tính */}
            <div className="flex flex-col gap-1.5">
              <Label>
                Giới tính <span className="text-destructive">*</span>
              </Label>
              <Controller
                name="gender"
                control={control}
                render={({ field }) => (
                  <Select
                    value={field.value ?? ""}
                    onValueChange={field.onChange}
                    items={GENDER_OPTIONS}
                  >
                    <SelectTrigger
                      className="w-full cursor-pointer"
                      aria-invalid={!!errors.gender}
                    >
                      <SelectValue placeholder="Chọn giới tính">
                        {(val) =>
                          val ? GENDER_LABEL_MAP[String(val)] ?? String(val) : "Chọn giới tính"
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {GENDER_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              {errors.gender && (
                <p className="text-xs text-destructive">
                  {errors.gender.message}
                </p>
              )}
            </div>

            {/* Dân tộc */}
            <div className="flex flex-col gap-1.5">
              <Label>Dân tộc</Label>
              <Controller
                name="ethnicity"
                control={control}
                render={({ field }) => (
                  <FormCombobox
                    options={ETHNICITIES}
                    value={field.value ?? ""}
                    onValueChange={field.onChange}
                    placeholder="Chọn dân tộc"
                    searchPlaceholder="Tìm dân tộc..."
                    emptyMessage="Không tìm thấy dân tộc."
                    aria-invalid={!!errors.ethnicity}
                  />
                )}
              />
              {errors.ethnicity && (
                <p className="text-xs text-destructive">
                  {errors.ethnicity.message}
                </p>
              )}
            </div>

            {/* Tôn giáo */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="religion">Tôn giáo</Label>
              <Input
                id="religion"
                placeholder="Không"
                {...register("religion")}
              />
              {errors.religion && (
                <p className="text-xs text-destructive">
                  {errors.religion.message}
                </p>
              )}
            </div>

            {/* Quốc tịch */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="nationality">Quốc tịch</Label>
              <Input
                id="nationality"
                placeholder="Việt Nam"
                {...register("nationality")}
              />
              {errors.nationality && (
                <p className="text-xs text-destructive">
                  {errors.nationality.message}
                </p>
              )}
            </div>

            {/* Số năm học tiếng Trung */}
            <div className="flex flex-col gap-1.5">
              <Label>Số năm học tiếng Trung</Label>
              <Controller
                name="chinese_study_years"
                control={control}
                render={({ field }) => (
                  <Select
                    value={normalizeChineseStudyYearsToOptionValue(field.value)}
                    onValueChange={(val) =>
                      field.onChange(parseChineseStudyOptionValue(val))
                    }
                    items={CHINESE_STUDY_DURATION_OPTIONS}
                    disabled={disabled}
                  >
                    <SelectTrigger
                      className="w-full cursor-pointer"
                      aria-invalid={!!errors.chinese_study_years}
                    >
                      <SelectValue placeholder="Chọn thời gian học">
                        {(val) =>
                          val
                            ? CHINESE_STUDY_DURATION_LABEL_MAP[String(val)] ??
                            String(val)
                            : "Chọn thời gian học"
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {CHINESE_STUDY_DURATION_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              {errors.chinese_study_years && (
                <p className="text-xs text-destructive">
                  {errors.chinese_study_years.message}
                </p>
              )}
            </div>
          </div>

          {/* Trường thông tin tài khoản khi khách chưa đăng nhập (Unified Guest Registration) */}
          {isGuest && (
            <div className="mt-5 pt-5 border-t border-border/60 grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cccd">
                  {isUnder14Profile
                    ? "Số định danh cá nhân (12 số trên Giấy khai sinh)"
                    : "Số CCCD / Căn cước (12 số)"}{" "}
                  <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="cccd"
                  inputMode="numeric"
                  maxLength={12}
                  placeholder={
                    isUnder14Profile
                      ? "VD: 040214001234 (12 số trên Giấy khai sinh)"
                      : "VD: 038099012345 (12 chữ số)"
                  }
                  aria-invalid={!!errors.cccd}
                  {...register("cccd")}
                />
                {errors.cccd && (
                  <p className="text-xs text-destructive">{errors.cccd.message}</p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="phone">
                  Số điện thoại <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="phone"
                  type="tel"
                  placeholder="0901234567"
                  aria-invalid={!!errors.phone}
                  {...register("phone")}
                />
                {errors.phone && (
                  <p className="text-xs text-destructive">{errors.phone.message}</p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="email">
                  Email <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="thisinh@example.com"
                  aria-invalid={!!errors.email}
                  {...register("email")}
                />
                {errors.email && (
                  <p className="text-xs text-destructive">{errors.email.message}</p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="password">
                  Mật khẩu tạo tài khoản <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="password"
                  type="password"
                  placeholder="Tối thiểu 8 ký tự (A-Z, a-z, 0-9, @!#...)"
                  aria-invalid={!!errors.password}
                  {...register("password")}
                />
                {errors.password && (
                  <p className="text-xs text-destructive">{errors.password.message}</p>
                )}
              </div>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
});
