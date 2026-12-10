/**
 * Logout Route — /dang-xuat
 *
 * Flow:
 * 1. Gọi backend POST /api/v1/auth/logout (nếu có token)
 * 2. Xóa session, refresh_token, user_info cookies và đặt cờ logged_out=1
 * 3. Đính kèm Cache-Control: no-store và redirect về /dang-nhap?logged_out=1
 */
import { redirect } from "react-router";
import { API_BASE_URL } from "~/lib/env.server";
import { buildClearAuthHeaders, NO_STORE_HEADERS } from "~/lib/auth.server";
import type { Route } from "./+types/dang-xuat";

export function headers() {
  return NO_STORE_HEADERS;
}

export async function loader({ request }: Route.LoaderArgs) {
  const cookieHeader = request.headers.get("Cookie") ?? "";
  const match = cookieHeader.match(/(?:^|;\s*)session=([^;]+)/);
  const token = match ? decodeURIComponent(match[1]) : null;

  if (token) {
    try {
      await fetch(`${API_BASE_URL}/api/v1/auth/logout`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
    } catch {
      // Bỏ qua lỗi network khi logout
    }
  }

  const clearHeaders = buildClearAuthHeaders({ markLoggedOut: true });
  const url = new URL(request.url);
  const isDeactivated = url.searchParams.get("reason") === "deactivated";
  const target = isDeactivated
    ? "/dang-nhap?deactivated=true&logged_out=1"
    : "/dang-nhap?logged_out=1";

  return redirect(target, { headers: clearHeaders });
}

export default function LogoutRoute() {
  return null;
}
