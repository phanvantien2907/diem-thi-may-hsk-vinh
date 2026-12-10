import { AlertTriangle, RotateCw } from "lucide-react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { OPTIMISTIC_LOCK_CONFLICT_MESSAGE } from "~/lib/optimistic-lock";

interface OptimisticConflictBannerProps {
  /** Thông điệp backend trả về (mặc định dùng câu chuẩn của hệ thống). */
  message?: string | null;
  /** Nạp lại dữ liệu mới nhất và điền đè form. */
  onReload: () => void;
  /** Hiển thị trạng thái đang tải lại. */
  isReloading?: boolean;
  className?: string;
}

/**
 * Banner cảnh báo xung đột phiên bản (HTTP 409 OPTIMISTIC_LOCK_CONFLICT).
 *
 * Đặt ngay trong Modal đang mở để Admin thấy lý do lưu thất bại mà KHÔNG bị mất
 * những gì vừa nhập. Nút "Tải lại dữ liệu mới nhất" nạp lại bản ghi (kèm `version` mới)
 * khi Admin đồng ý ghi đè form.
 */
export function OptimisticConflictBanner({
  message,
  onReload,
  isReloading = false,
  className,
}: OptimisticConflictBannerProps) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-amber-300/70 bg-amber-50 p-3 text-amber-900",
        "sm:flex-row sm:items-center sm:justify-between",
        className
      )}
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
        <div className="space-y-1">
          <p className="text-sm font-semibold">Dữ liệu vừa được thay đổi</p>
          <p className="text-xs leading-relaxed text-amber-800">
            {message?.trim() || OPTIMISTIC_LOCK_CONFLICT_MESSAGE}
          </p>
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onReload}
        disabled={isReloading}
        className="shrink-0 cursor-pointer rounded-full border-amber-300 bg-white/70 hover:bg-white"
      >
        <RotateCw className={cn("mr-1.5 size-3.5", isReloading && "animate-spin")} />
        Tải lại dữ liệu mới nhất
      </Button>
    </div>
  );
}
