import { redirect } from "react-router";
import { API_BASE_URL } from "./env.server.ts";
import type { UserProfile, JwtPayload } from "../types/auth.ts";

/**
 * Giải mã chuỗi JWT Payload an toàn cho môi trường Edge.
 * Không dùng Buffer (Node.js API) để tránh crash trên Cloudflare/Vercel Edge.
 */
export function decodeJwtPayload(token: string): JwtPayload | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    // Chuẩn hóa Base64URL sang Base64
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");

    // Decode base64. Dùng decodeURIComponent + escape để bảo toàn chuỗi Unicode (ví dụ tiếng Việt)
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    );

    return JSON.parse(jsonPayload) as JwtPayload;
  } catch (error) {
    console.error("[Auth] Error decoding JWT payload:", error);
    return null;
  }
}

/**
 * Header chuẩn chống trình duyệt lưu cache trang nội bộ (ngăn BFCache / Back button sau khi đăng xuất).
 */
export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
} as const;

/**
 * Kiểm tra JWT đã hết hạn theo trường `exp` (UNIX seconds) hay chưa.
 */
export function isJwtExpired(
  payload: JwtPayload | null,
  nowMs: number = Date.now()
): boolean {
  if (!payload || typeof payload.exp !== "number") return false;
  return payload.exp * 1000 <= nowMs;
}

/**
 * Kiểm tra xem request có mang cookie đánh dấu vừa đăng xuất (`logged_out=1`) hay không.
 */
export function isLoggedOutCookie(request: Request): boolean {
  const cookieHeader = request.headers.get("Cookie") ?? "";
  return /(?:^|;\s*)logged_out=1(?:;|$)/.test(cookieHeader);
}

/**
 * Tạo tập HTTP Headers xóa toàn bộ cookie phiên và đánh dấu trạng thái đã đăng xuất.
 */
export function buildClearAuthHeaders(
  options: { markLoggedOut?: boolean } = {}
): Headers {
  const headers = new Headers(NO_STORE_HEADERS);
  headers.append(
    "Set-Cookie",
    "session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"
  );
  headers.append(
    "Set-Cookie",
    "refresh_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"
  );
  headers.append(
    "Set-Cookie",
    "user_info=; Path=/; Max-Age=0; SameSite=Lax"
  );
  if (options.markLoggedOut !== false) {
    headers.append(
      "Set-Cookie",
      "logged_out=1; Path=/; Max-Age=86400; SameSite=Lax"
    );
  } else {
    headers.append(
      "Set-Cookie",
      "logged_out=; Path=/; Max-Age=0; SameSite=Lax"
    );
  }
  return headers;
}

/**
 * Lấy token hợp lệ (chưa hết hạn) từ header Cookie của request.
 */
export function getTokenFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get("Cookie") ?? "";
  const match = cookieHeader.match(/(?:^|;\s*)session=([^;]+)/);
  if (!match) return null;
  const token = decodeURIComponent(match[1]).trim();
  if (!token) return null;
  const payload = decodeJwtPayload(token);
  if (payload && isJwtExpired(payload)) {
    return null;
  }
  return token;
}

/**
 * Đọc thông tin user cơ bản đã lưu trữ từ cookie (nếu có).
 */
export function getUserInfoFromCookie(request: Request): Partial<UserProfile> | null {
  const cookieHeader = request.headers.get("Cookie") ?? "";
  const match = cookieHeader.match(/(?:^|;\s*)user_info=([^;]+)/);
  if (!match) return null;

  try {
    return JSON.parse(decodeURIComponent(match[1])) as Partial<UserProfile>;
  } catch {
    return null;
  }
}

/**
 * Lấy thông tin xác thực tùy chọn (Optional Auth) cho các trang hỗ trợ Guest-First
 * (như trang Quét CCCD & Đăng ký hồ sơ `/thong-tin-thi-sinh`, `/dang-ky`).
 * - Nếu chưa đăng nhập (không có cookie `session`): trả về `{ user: null, token: null }` mà KHÔNG redirect.
 * - Nếu đã có cookie `session`: đồng bộ với `/api/v1/me` và trả về `{ user, token }`.
 */
export async function getOptionalAuth(
  request: Request
): Promise<{ user: UserProfile | null; token: string | null }> {
  const token = getTokenFromRequest(request);
  if (!token) {
    return { user: null, token: null };
  }

  let user: UserProfile = {
    name: "Thí sinh dự thi",
    role: "Thí sinh",
  };

  const cachedUser = getUserInfoFromCookie(request);
  if (cachedUser) {
    user = { ...user, ...cachedUser };
  }

  const payload = decodeJwtPayload(token);
  if (payload) {
    if (payload.user_id && !user.username) {
      user.username = String(payload.user_id);
    }
    if (payload.user_role) {
      user.rawRole = String(payload.user_role);
      user.role =
        payload.user_role === "admin"
          ? "Quản trị viên"
          : payload.user_role === "candidate"
            ? "Thí sinh"
            : String(payload.user_role);
    }
    if (payload.full_name && typeof payload.full_name === "string") {
      user.full_name = payload.full_name;
      user.name = payload.full_name;
    }
  }

  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/me`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (response.ok) {
      const result = (await response.json()) as { data?: Record<string, unknown> };
      const data = result.data;
      if (data) {
        const isAdmin =
          data.role_id === 1 ||
          user.rawRole === "admin" ||
          (typeof data.role_code === "string" && data.role_code === "admin");
        user = {
          name:
            typeof data.full_name === "string"
              ? data.full_name
              : isAdmin
                ? "Quản trị viên"
                : user.name,
          full_name: typeof data.full_name === "string" ? data.full_name : user.full_name,
          email: typeof data.email === "string" ? data.email : user.email,
          username: typeof data.username === "string" ? data.username : user.username,
          cccd: typeof data.username === "string" ? data.username : user.cccd,
          phone: typeof data.phone === "string" ? data.phone : user.phone,
          role: isAdmin ? "Quản trị viên" : "Thí sinh",
          rawRole: isAdmin ? "admin" : user.rawRole || "candidate",
          has_pii_pin:
            typeof data.has_pii_pin === "boolean" ? data.has_pii_pin : user.has_pii_pin,
        };
      }
    }
  } catch (error) {
    console.error("[Auth] Optional sync with /me API failed:", error);
  }

  return { user, token };
}

/**
 * Hàm AuthGuard cốt lõi dùng cho các Route Loaders.
 * - Kiểm tra session token, nếu không có sẽ tự động redirect về /dang-nhap.
 * - Đồng bộ với /api/v1/me để lấy dữ liệu mới nhất.
 * - Trả về session hợp lệ gồm { user, token }.
 */
export async function requireAuth(request: Request): Promise<{ user: UserProfile; token: string }> {
  const token = getTokenFromRequest(request);

  if (!token) {
    const url = new URL(request.url);
    let returnTo = url.pathname + url.search;

    if (!returnTo || returnTo === "/" || returnTo.startsWith("/_") || returnTo.includes(".data")) {
      returnTo = "/thong-tin-thi-sinh";
    }

    throw redirect(
      `/dang-nhap${returnTo !== "/" && returnTo !== "/thong-tin-thi-sinh" ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}`
    );
  }

  // Thông tin mặc định
  let user: UserProfile = {
    name: "Thí sinh dự thi",
    role: "Thí sinh",
  };

  // 1. Phục hồi thông tin từ cookie
  const cachedUser = getUserInfoFromCookie(request);
  if (cachedUser) {
    user = { ...user, ...cachedUser };
  }

  // 2. Lấy thông tin cơ bản từ JWT Token
  const payload = decodeJwtPayload(token);
  if (payload) {
    if (payload.user_id && !user.username) {
      user.username = String(payload.user_id);
    }
    if (payload.user_role) {
      user.rawRole = String(payload.user_role);
      user.role = payload.user_role === "admin" ? "Quản trị viên" : (payload.user_role === "candidate" ? "Thí sinh" : String(payload.user_role));
    }
    if (payload.full_name && typeof payload.full_name === "string") {
      user.full_name = payload.full_name;
      user.name = payload.full_name;
    }
  }

  // 3. Đồng bộ hóa với API hệ thống
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/me`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (response.ok) {
      const result = (await response.json()) as { data?: Record<string, unknown> };
      const data = result.data;
      if (data) {
        const isAdmin = data.role_id === 1 || user.rawRole === "admin" || (typeof data.role_code === "string" && data.role_code === "admin");
        user = {
          name: typeof data.full_name === "string" ? data.full_name : (isAdmin ? "Quản trị viên" : user.name),
          full_name: typeof data.full_name === "string" ? data.full_name : user.full_name,
          email: typeof data.email === "string" ? data.email : user.email,
          username: typeof data.username === "string" ? data.username : user.username,
          cccd: typeof data.username === "string" ? data.username : user.cccd,
          phone: typeof data.phone === "string" ? data.phone : user.phone,
          role: isAdmin ? "Quản trị viên" : "Thí sinh",
          rawRole: isAdmin ? "admin" : (user.rawRole || "candidate"),
          has_pii_pin: typeof data.has_pii_pin === "boolean" ? data.has_pii_pin : user.has_pii_pin,
        };
      }
    }
  } catch (error) {
    // Không ném lỗi để tránh làm hỏng trải nghiệm người dùng khi API gián đoạn
    console.error("[Auth] Sync with /me API failed:", error);
  }

  return { user, token };
}

/**
 * Kiểm tra xem người dùng có phải là Quản trị viên (Admin) không.
 */
export function isUserAdmin(user: UserProfile, token?: string | null): boolean {
  if (user.rawRole === "admin") return true;
  if (user.role === "Quản trị viên" || user.role === "admin") return true;
  if (token) {
    const payload = decodeJwtPayload(token);
    if (payload?.user_role === "admin") return true;
  }
  return false;
}

/**
 * AuthGuard dành riêng cho các Route Quản trị (Admin).
 * - Yêu cầu đăng nhập, nếu chưa đăng nhập -> redirect sang /dang-nhap?returnTo=...
 * - Kiểm tra quyền Admin, nếu là thí sinh (candidate) -> redirect sang /thong-tin-thi-sinh
 * - Trả về session admin hợp lệ { user, token }
 */
export async function requireAdminAuth(request: Request): Promise<{ user: UserProfile; token: string }> {
  const { user, token } = await requireAuth(request);

  if (!isUserAdmin(user, token)) {
    // Thí sinh cố gắng truy cập trang quản trị -> chuyển hướng về giao diện thí sinh
    throw redirect("/thong-tin-thi-sinh");
  }

  return { user, token };
}
