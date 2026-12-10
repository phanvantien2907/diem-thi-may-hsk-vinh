/**
 * LogoutDialog — Dialog xác nhận đăng xuất
 *
 * Flow (Option A):
 * 1. Mở AlertDialog khi trigger được kích hoạt
 * 2. Khi xác nhận: fetch("/logout") để server xóa HttpOnly cookies
 * 3. Hiển thị toast thành công
 * 4. Navigate ngay đến /dang-nhap
 */
"use client";
import * as React from "react";
import { markClientLoggedOut } from "~/components/auth/AuthBackGuard";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";

interface LogoutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function LogoutDialog({ open, onOpenChange }: LogoutDialogProps) {
  const [isLoggingOut, setIsLoggingOut] = React.useState(false);

  async function handleLogout() {
    setIsLoggingOut(true);
    markClientLoggedOut();
    try {
      await fetch("/dang-xuat", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch {
      // Bỏ qua lỗi network — vẫn tiến hành đăng xuất & khóa điều hướng client-side
    } finally {
      if (typeof document !== "undefined") {
        document.cookie = "user_info=; Path=/; Max-Age=0; SameSite=Lax";
        document.cookie = "logged_out=1; Path=/; Max-Age=86400; SameSite=Lax";
      }
      window.location.replace("/dang-nhap?logged_out=1");
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>

      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Xác nhận đăng xuất ?</AlertDialogTitle>
          <AlertDialogDescription>
            Bạn có chắc chắn muốn đăng xuất khỏi hệ thống HSK Đại học Vinh?
            Bạn sẽ cần đăng nhập lại để tiếp tục.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <AlertDialogFooter>
          {/* Nút Hủy */}
          <AlertDialogCancel className="rounded-full cursor-pointer">
            Hủy
          </AlertDialogCancel>

          {/* Nút Đăng xuất — variant destructive */}
          <AlertDialogAction
            variant="destructive"
            className="rounded-full cursor-pointer hover:opacity-90 transition-opacity"
            onClick={handleLogout}
            disabled={isLoggingOut}
          >
            {isLoggingOut ? (
              "Đang đăng xuất..."
            ) : (
              <>
                Đăng xuất
              </>
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
