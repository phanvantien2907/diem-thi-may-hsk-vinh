/**
 * ImageDropzone — Component chọn / kéo-thả ảnh cho Hồ sơ thí sinh
 *
 * Hỗ trợ 2 luồng chuyên biệt:
 * 1. Ảnh chân dung 3×4 (`aspectRatio="portrait"`):
 *    - Khung 3:4, chỉ nhận JPG/PNG ≤ 5MB
 *    - Hỗ trợ nút "Cắt lại ảnh gốc" & "Chọn ảnh khác" ngay tại chỗ khi AI từ chối (không cần tải lại từ đầu)
 * 2. Ảnh CCCD mặt trước/sau (`aspectRatio="id_card"` | `"landscape"`):
 *    - Không ép cắt cứng (hiển thị toàn vẹn `object-contain` tránh mất góc/thông tin thẻ)
 *    - Khung dẫn chuẩn ID-1 ~1.58:1 (85.6 × 54 mm) phủ lên ảnh để thí sinh đối chiếu
 *    - Cảnh báo mềm (soft warning) nếu ảnh bị dọc hoặc tỉ lệ lệch xa thẻ ngang
 *    - Nút xoay ảnh 90° trực tiếp
 */
import * as React from "react";
import {
  ImagePlus,
  X,
  Loader2,
  CheckCircle2,
  RotateCw,
  Crop,
  AlertTriangle,
  Sparkles,
} from "lucide-react";
import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import { validateImageFile } from "~/lib/cloudinary";
import { IMAGE_ACCEPT_JPG_PNG } from "~/lib/imageFile";

export interface ImageDropzoneProps {
  /** Label hiển thị phía trên */
  label: string;
  /** URL ảnh hiện tại (nếu đã chọn hoặc đã upload) */
  value?: string;
  /** Callback khi user chọn file hợp lệ */
  onFileSelect: (file: File) => void;
  /** Callback khi user xóa hoàn toàn ảnh */
  onClear: () => void;
  /** Đang upload hoặc đang kiểm định AI / quét OCR */
  uploading?: boolean;
  /** Dòng text thông báo trạng thái khi đang upload / phân tích AI */
  uploadingText?: string;
  /** Thông báo lỗi (ví dụ lý do AI từ chối ảnh chân dung) */
  error?: string;
  /** Cảnh báo mềm không chặn upload (ví dụ ảnh CCCD bị chụp dọc hoặc lệch tỉ lệ 1.58:1) */
  softWarning?: string | null;
  /** Tỉ lệ khung ảnh: portrait (3:4) hoặc id_card / landscape (85.6×54mm ≈ 1.58:1) */
  aspectRatio?: "portrait" | "id_card" | "landscape";
  /** Disabled state */
  disabled?: boolean;
  /** Đã vượt qua kiểm định AI (hiển thị badge chuẩn trên ảnh) */
  isValidated?: boolean;
  /** Chuỗi accept cho thẻ input file (mặc định JPG/PNG) */
  accept?: string;
  /** Hàm validate nhanh tùy chỉnh khi chọn file */
  validateFile?: (file: File) => string | null;
  /** Hiển thị khung dẫn thẻ CCCD 1.58:1 (85.6 × 54 mm) đè lên ảnh preview */
  showIdCardGuideFrame?: boolean;
  /** Cho phép xoay ảnh 90° (dành cho ảnh CCCD chụp dọc) */
  onRotate90?: () => void;
  /** Trạng thái đang xử lý xoay ảnh */
  isRotating?: boolean;
  /** Cho phép mở lại modal cắt từ ảnh gốc đang lưu sẵn (không phải chọn/tải lại từ đầu) */
  canRecrop?: boolean;
  /** Callback mở modal cắt lại ảnh gốc */
  onRecrop?: () => void;
  /** Callback ép quét lại AI (gửi X-Force-Rescan: true bỏ qua bộ đệm) */
  onForceRescan?: () => void;
}

export function ImageDropzone({
  label,
  value,
  onFileSelect,
  onClear,
  uploading = false,
  uploadingText,
  error,
  softWarning,
  aspectRatio = "id_card",
  disabled = false,
  isValidated = false,
  accept = IMAGE_ACCEPT_JPG_PNG,
  validateFile,
  showIdCardGuideFrame = false,
  onRotate90,
  isRotating = false,
  canRecrop = false,
  onRecrop,
  onForceRescan,
}: ImageDropzoneProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = React.useState(false);
  const [localError, setLocalError] = React.useState<string | null>(null);

  const displayError = error || localError;
  const isBusy = uploading || isRotating;
  const isIdCardLayout = aspectRatio === "id_card" || aspectRatio === "landscape";

  function handleFile(file: File) {
    setLocalError(null);
    const validationError = validateFile
      ? validateFile(file)
      : validateImageFile(file);
    if (validationError) {
      setLocalError(validationError);
      return;
    }
    onFileSelect(file);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragOver(false);
    if (disabled || isBusy) return;
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    // Reset input để có thể chọn lại cùng file
    e.target.value = "";
  }

  // Portrait: đúng 3:4 (0.75) | CCCD: đúng tỉ lệ thẻ chuẩn 85.6 × 53.98 mm (1.586:1)
  const aspectClass =
    aspectRatio === "portrait" ? "aspect-[3/4]" : "aspect-[8560/5398]";

  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground truncate">
          {label}
        </span>
        {isIdCardLayout && (
          <span className="text-[11px] text-muted-foreground shrink-0">
            Khung chuẩn 1.586:1
          </span>
        )}
      </div>

      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={`Upload ${label}`}
        aria-disabled={disabled || isBusy}
        className={cn(
          "relative flex cursor-pointer items-center justify-center overflow-hidden rounded-xl border-2 border-dashed transition-colors",
          aspectClass,
          isDragOver && !disabled
            ? "border-primary bg-primary/5"
            : "border-border bg-muted/30 hover:border-muted-foreground/40 hover:bg-muted/50",
          (disabled || isBusy) && "pointer-events-none opacity-65",
          displayError && "border-destructive/60 bg-destructive/5",
          !displayError && softWarning && "border-amber-500/60"
        )}
        onClick={() => !disabled && !isBusy && inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (!disabled && !isBusy) inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled && !isBusy) setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={handleDrop}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="sr-only"
          onChange={handleChange}
          disabled={disabled || isBusy}
          tabIndex={-1}
        />

        {/* Uploading / Rotating overlay */}
        {isBusy && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-background/80 px-3 text-center backdrop-blur-[2px]">
            <Loader2 className="size-6 animate-spin text-primary" />
            <span className="text-xs font-medium text-foreground">
              {isRotating
                ? "Đang xoay ảnh 90°..."
                : uploadingText || "Đang xử lý ảnh..."}
            </span>
          </div>
        )}

        {/* Preview image */}
        {value ? (
          <>
            <img
              src={value}
              alt={label}
              className={cn(
                "absolute inset-0 h-full w-full",
                isIdCardLayout
                  ? "object-contain bg-foreground/5 p-1"
                  : "object-cover"
              )}
            />

            {/* Khung dẫn ~1.58:1 (85.6 × 54 mm) phủ đè lên ảnh CCCD để kiểm tra thẻ nằm trọn trong khung */}
            {showIdCardGuideFrame && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-2.5 z-10 rounded-lg border border-dashed border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.18)]"
              >
                <span className="absolute -top-0.5 -left-0.5 size-3.5 rounded-tl-md border-t-2 border-l-2 border-primary" />
                <span className="absolute -top-0.5 -right-0.5 size-3.5 rounded-tr-md border-t-2 border-r-2 border-primary" />
                <span className="absolute -bottom-0.5 -left-0.5 size-3.5 rounded-bl-md border-b-2 border-l-2 border-primary" />
                <span className="absolute -bottom-0.5 -right-0.5 size-3.5 rounded-br-md border-b-2 border-r-2 border-primary" />
                <span className="absolute left-1.5 top-1 rounded bg-foreground/70 px-1.5 py-0.5 text-[9px] font-medium text-background">
                  Khung thẻ 85.6×54mm
                </span>
              </div>
            )}

            {/* Validated badge */}
            {isValidated && (
              <div className="absolute left-1.5 top-1.5 z-10">
                <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-medium text-primary-foreground shadow-xs">
                  <CheckCircle2 className="size-2.5" /> Đạt chuẩn AI
                </span>
              </div>
            )}

            {/* Clear button */}
            {!disabled && !isBusy && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLocalError(null);
                  onClear();
                }}
                className="absolute right-1.5 top-1.5 z-10 flex size-6 items-center justify-center rounded-full bg-foreground/75 text-background transition-colors hover:bg-foreground/95 cursor-pointer"
                aria-label={`Xóa ${label}`}
              >
                <X className="size-3.5" />
              </button>
            )}

            {/* Floating bottom controls: Chỉnh sửa khung hình (Re-crop), Quét lại AI & Xoay 90° */}
            {!disabled && !isBusy && (onRotate90 || onForceRescan || (canRecrop && onRecrop)) && (
              <div className="absolute bottom-2 right-2 z-10 flex flex-wrap justify-end items-center gap-1.5">
                {canRecrop && onRecrop && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRecrop();
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-foreground/80 px-2.5 py-1 text-[11px] font-medium text-background shadow-xs backdrop-blur-xs transition-colors hover:bg-foreground cursor-pointer"
                    aria-label={`Chỉnh sửa khung hình ${label}`}
                  >
                    <Crop className="size-3" />
                    Chỉnh sửa khung hình
                  </button>
                )}
                {onForceRescan && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onForceRescan();
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-primary/90 px-2.5 py-1 text-[11px] font-medium text-primary-foreground shadow-xs backdrop-blur-xs transition-colors hover:bg-primary cursor-pointer"
                    aria-label={`Quét lại AI ${label}`}
                  >
                    <Sparkles className="size-3" />
                    Quét lại AI
                  </button>
                )}
                {onRotate90 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRotate90();
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-foreground/80 px-2.5 py-1 text-[11px] font-medium text-background shadow-xs backdrop-blur-xs transition-colors hover:bg-foreground cursor-pointer"
                    aria-label={`Xoay 90° ${label}`}
                  >
                    <RotateCw className="size-3" />
                    Xoay 90°
                  </button>
                )}
              </div>
            )}
          </>
        ) : (
          /* Empty state (hoặc trạng thái sau khi ảnh chân dung bị từ chối nhưng vẫn giữ ảnh gốc trong bộ nhớ) */
          <div className="flex flex-col items-center justify-center gap-1.5 px-3 text-center text-muted-foreground">
            {showIdCardGuideFrame && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-3 rounded-lg border border-dashed border-muted-foreground/30"
              />
            )}
            <ImagePlus className="size-6" aria-hidden="true" />
            <span className="text-xs font-medium">
              {aspectRatio === "portrait"
                ? "Chọn hoặc kéo thả ảnh (JPG/PNG)"
                : "Chọn ảnh"}
            </span>
            <span className="text-[10px] text-muted-foreground/80">
              {aspectRatio === "portrait"
                ? "Mở khung cắt 3×4 • Tối đa 5MB"
                : "Đặt thẻ nằm gọn trong khung • Tối đa 5MB"}
            </span>
          </div>
        )}
      </div>

      {/* Khi bị từ chối hoặc đang còn ảnh gốc chân dung: cho phép Cắt lại ảnh gốc ngay mà không cần tải lại từ đầu */}
      {aspectRatio === "portrait" && canRecrop && onRecrop && !value && !disabled && !isBusy && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRecrop}
            className="rounded-full cursor-pointer h-7 px-2.5 text-xs"
          >
            <Crop className="size-3 mr-1" />
            Chỉnh sửa khung hình
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => inputRef.current?.click()}
            className="rounded-full cursor-pointer h-7 px-2.5 text-xs"
          >
            <ImagePlus className="size-3 mr-1" />
            Chọn ảnh khác
          </Button>
        </div>
      )}

      {/* Soft warning (không chặn tải lên — dành cho ảnh CCCD chụp dọc hoặc tỉ lệ lệch) */}
      {!displayError && softWarning && (
        <div
          role="status"
          className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-snug text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="size-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>{softWarning}</span>
        </div>
      )}

      {/* Error message */}
      {displayError && (
        <p role="alert" className="text-xs text-destructive leading-snug">
          {displayError}
        </p>
      )}
    </div>
  );
}
