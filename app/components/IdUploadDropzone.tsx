import * as React from "react";
import {
  UploadCloud,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Crop,
} from "lucide-react";
import {
  computeSourceImageHash,
  getBufferedOCRBySourceHash,
  isOCRUploadAbortedError,
  setBufferedOCRBySourceHash,
  uploadOCRDocumentFile,
  type OCRResultData,
  type OCRStatus,
} from "~/hooks/useOCRScanner";
import { IMAGE_ACCEPT_JPG_PNG, isAcceptedImageFile } from "~/lib/imageFile";
import { ImageCropDialog } from "~/components/candidate/ImageCropDialog";
import { cn } from "~/lib/utils";

export interface IdUploadDropzoneProps {
  /** Trạng thái hiện tại từ `useOCRScanner` */
  status: OCRStatus;
  /** Tiến độ quét (0-100) từ `useOCRScanner` */
  progress: number;
  /** Thông báo lỗi nếu tải lên hoặc trích xuất OCR thất bại */
  error: string | null;
  /** Kích hoạt tức thì (< 50ms) sau khi người dùng xác nhận cắt ảnh */
  onOptimisticStart: () => void;
  /** Kích hoạt khi `POST /api/v1/cccd/upload` trả về `202 Accepted` kèm `task_id` */
  onTaskCreated: (taskId: string) => void;
  /** Kích hoạt khi có lỗi kiểm tra tệp hoặc lỗi mạng */
  onError: (message: string) => void;
  /** Callback tùy chọn để truyền File đã cắt sang form hồ sơ */
  onFileSelected?: (file: File) => void;
  /** Callback khi re-crop trên cùng ảnh gốc hit bộ đệm RAM (< 5ms, không gọi API) */
  onBufferHit?: (data: OCRResultData) => void;
  /** Dữ liệu OCR đã trích xuất gần nhất (để nạp vào bộ đệm sourceHash) */
  lastCompletedData?: OCRResultData | null;
  /** Base API URL (ví dụ: `http://localhost:8080`) */
  apiBaseUrl: string;
  /** Optional JWT Access Token (Null/undefined cho phép chạy ở chế độ Guest-First) */
  token?: string | null;
  /** Vô hiệu hóa tương tác */
  disabled?: boolean;
}

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

export const IdUploadDropzone = React.memo(function IdUploadDropzone({
  status,
  progress,
  error,
  onOptimisticStart,
  onTaskCreated,
  onError,
  onFileSelected,
  onBufferHit,
  lastCompletedData,
  apiBaseUrl,
  token,
  disabled = false,
}: IdUploadDropzoneProps) {
  const [isDragging, setIsDragging] = React.useState(false);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [originalFile, setOriginalFile] = React.useState<File | null>(null);
  const [croppedFileState, setCroppedFileState] = React.useState<File | null>(null);
  const [sourceHash, setSourceHash] = React.useState<string | null>(null);
  const [isCropOpen, setIsCropOpen] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const isScanning = status === "QUEUED" || status === "PROCESSING";

  // Ghi kết quả OCR thành công vào bộ đệm RAM theo sourceHash
  React.useEffect(() => {
    if (status === "COMPLETED" && lastCompletedData && sourceHash) {
      setBufferedOCRBySourceHash(sourceHash, lastCompletedData);
    }
  }, [status, lastCompletedData, sourceHash]);

  React.useEffect(() => {
    return () => {
      if (previewUrl && previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  // Chặn file chọn/thả: tính sourceHash ảnh gốc và mở hộp thoại cắt, KHÔNG gọi API cho đến khi Enter/Xác nhận
  const interceptSelectedFile = React.useCallback(
    (file: File) => {
      if (!isAcceptedImageFile(file)) {
        onError("Định dạng tệp không hợp lệ. Chỉ chấp nhận ảnh .JPG, .JPEG hoặc .PNG.");
        return;
      }
      if (file.size > MAX_FILE_SIZE_BYTES) {
        onError("Kích thước ảnh vượt quá giới hạn 5MB.");
        return;
      }
      setOriginalFile(file);
      setSourceHash(null);
      void computeSourceImageHash(file, "front").then(setSourceHash);
      setIsCropOpen(true);
    },
    [onError]
  );

  // Sau khi người dùng nhấn Enter hoặc "Xác nhận": kiểm tra bộ đệm sourceHash trước khi gọi API
  const dispatchCroppedFile = React.useCallback(
    async (croppedFile: File, forceRescan = false) => {
      setCroppedFileState(croppedFile);
      const nextPreview = URL.createObjectURL(croppedFile);
      setPreviewUrl((prev) => {
        if (prev && prev.startsWith("blob:")) URL.revokeObjectURL(prev);
        return nextPreview;
      });
      onFileSelected?.(croppedFile);

      const resolvedSourceHash =
        sourceHash ||
        (originalFile ? await computeSourceImageHash(originalFile, "front") : undefined);
      if (resolvedSourceHash && !sourceHash) {
        setSourceHash(resolvedSourceHash);
      }

      // Zero-API Re-Crop Fast Path (< 5ms)
      if (!forceRescan && resolvedSourceHash) {
        const buffered = getBufferedOCRBySourceHash(resolvedSourceHash);
        if (buffered && onBufferHit) {
          onBufferHit(buffered);
          return;
        }
      }

      onOptimisticStart();
      try {
        const res = await uploadOCRDocumentFile(
          apiBaseUrl,
          croppedFile,
          token,
          fetch,
          "front",
          {
            sourceImageHash: resolvedSourceHash,
            forceRescan,
          }
        );
        onTaskCreated(res.task_id);
      } catch (err) {
        if (isOCRUploadAbortedError(err)) return;
        const msg =
          err instanceof Error
            ? err.message
            : "Lỗi kết nối máy chủ khi tải ảnh CCCD / Căn cước.";
        onError(msg);
      }
    },
    [
      apiBaseUrl,
      onBufferHit,
      onError,
      onFileSelected,
      onOptimisticStart,
      onTaskCreated,
      originalFile,
      sourceHash,
      token,
    ]
  );

  const handleDrop = React.useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);
      if (disabled || isScanning) return;

      const droppedFile = e.dataTransfer.files?.[0];
      if (droppedFile) {
        interceptSelectedFile(droppedFile);
      }
    },
    [disabled, isScanning, interceptSelectedFile]
  );

  const handleFileChange = React.useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const selectedFile = e.target.files?.[0];
      if (selectedFile) {
        interceptSelectedFile(selectedFile);
      }
      e.target.value = "";
    },
    [interceptSelectedFile]
  );

  return (
    <div className="w-full space-y-2">
      <div
        role="button"
        tabIndex={disabled || isScanning ? -1 : 0}
        onClick={() => !disabled && !isScanning && fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !disabled && !isScanning) {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled && !isScanning) setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragging(false);
        }}
        onDrop={handleDrop}
        className={cn(
          "relative overflow-hidden rounded-xl border-2 border-dashed p-4 transition-colors duration-150 cursor-pointer min-h-[148px] flex flex-col justify-center",
          isDragging
            ? "border-primary bg-primary/5"
            : status === "COMPLETED"
              ? "border-emerald-500/60 bg-emerald-500/5"
              : status === "FAILED"
                ? "border-destructive/60 bg-destructive/5"
                : "border-border bg-muted/20 hover:border-primary/50 hover:bg-muted/40",
          (disabled || isScanning) && "pointer-events-none opacity-80"
        )}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={IMAGE_ACCEPT_JPG_PNG}
          onChange={handleFileChange}
          className="sr-only"
          disabled={disabled || isScanning}
        />

        <div className="flex flex-col sm:flex-row items-center gap-4">
          {previewUrl ? (
            <div className="relative aspect-[8560/5398] w-44 shrink-0 overflow-hidden rounded-lg border border-border bg-foreground/10">
              <img
                src={previewUrl}
                alt="Ảnh mặt trước CCCD / Căn cước"
                className="h-full w-full object-cover"
              />
              {!isScanning && !disabled && originalFile && (
                <div className="absolute bottom-1 right-1 z-10 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsCropOpen(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-foreground/80 px-2 py-0.5 text-[10px] font-medium text-background hover:bg-foreground cursor-pointer"
                    aria-label="Chỉnh sửa khung hình mặt trước"
                  >
                    <Crop className="size-2.5" />
                    Chỉnh sửa
                  </button>
                  {croppedFileState && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void dispatchCroppedFile(croppedFileState, true);
                      }}
                      className="inline-flex items-center gap-0.5 rounded-full bg-primary/90 px-2 py-0.5 text-[10px] font-medium text-primary-foreground hover:bg-primary cursor-pointer"
                      aria-label="Quét lại AI mặt trước"
                    >
                      <Sparkles className="size-2.5" />
                      Quét lại AI
                    </button>
                  )}
                </div>
              )}
              {isScanning && (
                <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                  <div className="h-1 w-full bg-primary animate-pulse shadow-[0_0_12px_rgba(59,130,246,0.9)]" />
                </div>
              )}
            </div>
          ) : (
            <div className="flex aspect-[8560/5398] w-44 shrink-0 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background text-muted-foreground">
              <UploadCloud className="size-6 mb-1 text-primary" />
              <span className="text-[11px] font-medium">Quét mặt trước</span>
              <span className="text-[10px] text-muted-foreground/80">Khung 1.586:1</span>
            </div>
          )}

          <div className="flex-1 min-w-0 w-full">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="size-4 text-primary shrink-0" />
                <p className="text-sm font-semibold text-foreground truncate">
                  Quét tự động CCCD / Căn cước (12 số)
                </p>
              </div>
              <span
                className={cn(
                  "inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                  isScanning && "bg-primary/15 text-primary",
                  status === "COMPLETED" && "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                  status === "FAILED" && "bg-destructive/15 text-destructive",
                  status === "IDLE" && "bg-muted text-muted-foreground"
                )}
              >
                {status === "IDLE" && "Sẵn sàng quét"}
                {status === "QUEUED" && "Đang xếp hàng..."}
                {status === "PROCESSING" && "Đang bóc tách OCR..."}
                {status === "COMPLETED" && "Đã điền tự động"}
                {status === "FAILED" && "Lỗi trích xuất"}
              </span>
            </div>

            <p className="mt-1 text-xs text-muted-foreground">
              Chọn hoặc kéo thả ảnh mặt trước (.JPG, .PNG ≤ 5MB) để mở khung căn chỉnh 1.586:1 rồi nhấn Enter để gửi quét OCR.
            </p>

            <div className="mt-2.5 h-6 flex flex-col justify-center">
              {isScanning ? (
                <div className="w-full space-y-1">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-primary transition-all duration-300 ease-out"
                      style={{ width: `${Math.max(progress, 15)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-primary font-medium">
                    <span>Đang trích xuất văn bản trên thẻ...</span>
                    <span>{progress}%</span>
                  </div>
                </div>
              ) : status === "COMPLETED" ? (
                <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="size-3.5 shrink-0" />
                  <span>Đã điền tự động vào biểu mẫu. Vui lòng kiểm tra lại thông tin trước khi lưu.</span>
                </p>
              ) : status === "FAILED" && error ? (
                <p
                  className="flex items-center gap-1.5 text-xs font-medium text-destructive truncate"
                  title={error}
                >
                  <AlertCircle className="size-3.5 shrink-0" />
                  <span className="truncate">{error}</span>
                </p>
              ) : (
                <p className="text-xs text-muted-foreground/80">
                  Kéo thả ảnh mặt trước CCCD / Căn cước vào đây hoặc nhấn để chọn tệp từ máy tính
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Hộp thoại cắt Pre-OCR cho Mặt trước CCCD */}
      <ImageCropDialog
        open={isCropOpen}
        onOpenChange={setIsCropOpen}
        mode="cccd_front"
        sourceFile={originalFile}
        onConfirm={(croppedFile) => {
          void dispatchCroppedFile(croppedFile, false);
        }}
      />
    </div>
  );
});
