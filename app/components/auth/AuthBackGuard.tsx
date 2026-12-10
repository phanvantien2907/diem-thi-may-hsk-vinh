"use client";

import * as React from "react";

export const HSK_LOGGED_OUT_STORAGE_KEY = "hsk_logged_out";
export const HSK_LOGOUT_BROADCAST_KEY = "hsk_logout_at";

function hasLoggedOutMarker(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.sessionStorage.getItem(HSK_LOGGED_OUT_STORAGE_KEY) === "1") {
      return true;
    }
  } catch {
    // Ignore storage access errors in restricted webviews
  }
  if (typeof document !== "undefined") {
    if (/(?:^|;\s*)logged_out=1(?:;|$)/.test(document.cookie)) {
      return true;
    }
  }
  return false;
}

function hasClientUserInfoCookie(): boolean {
  if (typeof document === "undefined") return true;
  return /(?:^|;\s*)user_info=[^;]+/.test(document.cookie);
}

export function markClientLoggedOut(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(HSK_LOGGED_OUT_STORAGE_KEY, "1");
    window.localStorage.setItem(HSK_LOGOUT_BROADCAST_KEY, String(Date.now()));
  } catch {
    // Ignore storage errors
  }
}

export function clearClientLoggedOut(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(HSK_LOGGED_OUT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  if (typeof document !== "undefined") {
    document.cookie = "logged_out=; Path=/; Max-Age=0; SameSite=Lax";
  }
}

interface AuthBackGuardProps {
  /**
   * Khi true, bắt buộc phải còn cookie phiên (`user_info`) trên trình duyệt.
   * Nếu trang được khôi phục từ BFCache hoặc Back sau khi đăng xuất, lập tức khóa và đẩy về /dang-nhap.
   */
  requireSession?: boolean;
  children: React.ReactNode;
}

/**
 * Chặn triệt để hành vi nhấn Back trên trình duyệt (bao gồm BFCache `pageshow`, `popstate`,
 * hoặc đăng xuất từ tab khác qua `storage`) để không thể quay lại bất kỳ trang nội bộ nào sau khi đăng xuất.
 */
export function AuthBackGuard({
  requireSession = true,
  children,
}: AuthBackGuardProps) {
  const [isBlocked, setIsBlocked] = React.useState(false);

  const verifyAccessOrRedirect = React.useCallback(() => {
    if (typeof window === "undefined") return;

    const loggedOut = hasLoggedOutMarker();
    const missingRequiredCookie = requireSession && !hasClientUserInfoCookie();

    if (loggedOut || missingRequiredCookie) {
      setIsBlocked(true);
      window.location.replace("/dang-nhap?logged_out=1");
    }
  }, [requireSession]);

  React.useEffect(() => {
    verifyAccessOrRedirect();

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        verifyAccessOrRedirect();
        return;
      }
      verifyAccessOrRedirect();
    };

    const handlePopState = () => {
      verifyAccessOrRedirect();
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        verifyAccessOrRedirect();
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === HSK_LOGOUT_BROADCAST_KEY && event.newValue) {
        setIsBlocked(true);
        window.location.replace("/dang-nhap?logged_out=1");
      }
    };

    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("popstate", handlePopState);
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("storage", handleStorage);

    return () => {
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("popstate", handlePopState);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("storage", handleStorage);
    };
  }, [verifyAccessOrRedirect]);

  if (isBlocked) {
    return null;
  }

  return <>{children}</>;
}
