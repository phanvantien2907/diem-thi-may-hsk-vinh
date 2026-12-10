import * as React from "react";
import { redirect, Outlet, useLoaderData, useNavigation, useRevalidator, Link } from "react-router";
import type { Route } from "./+types/_app";

import { SidebarProvider, SidebarTrigger, SidebarInset } from "~/components/ui/sidebar";
import { Separator } from "~/components/ui/separator";
import { AppSidebar } from "~/components/layout/AppSidebar";
import { DashboardSkeleton } from "~/components/layout/DashboardSkeleton";
import { ContentSkeleton } from "~/components/layout/ContentSkeleton";
import { ProfileRejectionWarningDialog } from "~/components/candidate/ProfileRejectionWarningDialog";
import { NotificationProvider } from "~/components/shared/NotificationProvider";
import { NotificationBell } from "~/components/shared/NotificationBell";
import { AuthBackGuard } from "~/components/auth/AuthBackGuard";
import { EyeIcon, ShieldCheckIcon } from "lucide-react";

import { getOptionalAuth, isLoggedOutCookie, NO_STORE_HEADERS, requireAuth } from "~/lib/auth.server";
import { API_BASE_URL, PUBLIC_API_BASE_URL } from "~/lib/env.server";
import type { CandidateStatusInfo, CandidateResponseDTO, DocumentResponseDTO } from "~/types/candidate";
import type { UserProfile } from "~/types/auth";

export function headers() {
  return NO_STORE_HEADERS;
}

// ─── Loader — Guest-First on /thong-tin-thi-sinh, AuthGuard on other routes ─
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const isGuestAllowedRoute =
    url.pathname === "/thong-tin-thi-sinh" ||
    url.pathname.startsWith("/thong-tin-thi-sinh");

  let user: UserProfile;
  let token: string | null = null;

  if (isGuestAllowedRoute) {
    const opt = await getOptionalAuth(request);
    if (!opt.token && isLoggedOutCookie(request)) {
      throw redirect("/dang-nhap");
    }
    token = opt.token;
    user = opt.user ?? {
      name: "Khách (Chưa đăng nhập)",
      full_name: "",
      email: "Quét CCCD để tạo hồ sơ",
      role: "Thí sinh",
      rawRole: "guest",
    };
  } else {
    const auth = await requireAuth(request);
    user = auth.user;
    token = auth.token;
  }

  const isAdmin = user.rawRole === "admin" || user.role === "Quản trị viên" || user.role === "admin";

  let candidateStatus: CandidateStatusInfo = {
    isRejected: false,
    rejectionReason: null,
    verificationStatus: null,
    hasProfile: false,
    hasDocument: false,
    latestDocument: null,
    profile: null,
  };

  if (!isAdmin && token) {
    try {
      const [profileRes, docsRes] = await Promise.all([
        fetch(`${API_BASE_URL}/api/v1/me/candidate-profile`, {
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => null),
        fetch(`${API_BASE_URL}/api/v1/me/candidate-profile/documents`, {
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => null),
      ]);

      let profileData: CandidateResponseDTO | null = null;
      if (profileRes && profileRes.ok) {
        const pJson = await profileRes.json().catch(() => null);
        profileData = pJson?.data ?? null;
      }

      let latestDoc: DocumentResponseDTO | null = null;
      if (docsRes && docsRes.ok) {
        const dJson = await docsRes.json().catch(() => null);
        const docs = Array.isArray(dJson?.data)
          ? dJson.data
          : dJson?.data
            ? [dJson.data]
            : [];
        latestDoc = docs[0] ?? null;
      }

      const isRejected = latestDoc?.verification_status?.toLowerCase() === "rejected";
      const rejectionReason = latestDoc?.rejection_reason || (latestDoc as any)?.reject_reason || null;

      candidateStatus = {
        isRejected,
        rejectionReason,
        verificationStatus: latestDoc?.verification_status ?? null,
        hasProfile: Boolean(profileData && profileData.id && profileData.full_name),
        hasDocument: Boolean(latestDoc && latestDoc.id),
        latestDocument: latestDoc,
        profile: profileData,
      };
    } catch (err) {
      console.error("[CandidateStatus] Error fetching status in layout:", err);
    }
  }

  return {
    user,
    token,
    isGuestSession: isGuestAllowedRoute && !token,
    apiBaseUrl: PUBLIC_API_BASE_URL,
    candidateStatus,
  };
}

// ─── Meta ──────────────────────────────────────────────────────────────────────
export const meta: Route.MetaFunction = () => [
  { title: "Trang chủ" },
  {
    name: "description",
    content: "Hệ thống đăng ký thi HSK máy tính Trường Đại học Vinh",
  },
];

// ─── HydrateFallback — Skeleton hiển thị trong quá trình SSR hydration ──────────────
export function HydrateFallback() {
  return <DashboardSkeleton />;
}

// ─── Layout Component ─────────────────────────────────────────────────────────────
export default function AppLayout() {
  const { user, token, isGuestSession, apiBaseUrl, candidateStatus } = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const isNavigating = navigation.state === "loading";
  const isAdmin = user.rawRole === "admin" || user.role === "Quản trị viên" || user.role === "admin";

  const [isRejectionDialogOpen, setIsRejectionDialogOpen] = React.useState(
    Boolean(candidateStatus?.isRejected)
  );

  // Cập nhật trạng thái dialog nếu candidateStatus thay đổi khi revalidate
  React.useEffect(() => {
    if (candidateStatus?.isRejected) {
      setIsRejectionDialogOpen(true);
    } else {
      setIsRejectionDialogOpen(false);
    }
  }, [candidateStatus?.isRejected]);

  // Lắng nghe sự kiện PROFILE_STATUS_UPDATED từ WebSocket để đồng bộ trạng thái hồ sơ toàn cục
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const handleProfileStatusUpdated = () => {
      if (revalidator.state === "idle") {
        revalidator.revalidate();
      }
    };
    window.addEventListener("hsk:profile-status-updated", handleProfileStatusUpdated);
    return () => {
      window.removeEventListener("hsk:profile-status-updated", handleProfileStatusUpdated);
    };
  }, [revalidator]);

  return (
    <AuthBackGuard requireSession={!isGuestSession}>
      <NotificationProvider token={token} apiBaseUrl={apiBaseUrl}>
      <SidebarProvider>
        {/* Modal cảnh báo bắt buộc khi hồ sơ thí sinh bị từ chối */}
        {candidateStatus?.isRejected && (
          <ProfileRejectionWarningDialog
            open={isRejectionDialogOpen}
            onOpenChange={setIsRejectionDialogOpen}
            rejectionReason={candidateStatus.rejectionReason}
          />
        )}

        {/* Sidebar — tự động collapse thành Sheet trên mobile */}
        <AppSidebar user={user} candidateStatus={candidateStatus} />

        {/* Main content area */}
        <SidebarInset className="min-w-0 overflow-hidden">
          {/* ── Top bar: Sidebar toggle + breadcrumb area + Notification Bell ── */}
          <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b px-4 sm:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              {/* Hamburger trigger (mobile) / collapse toggle (desktop) */}
              <SidebarTrigger
                className="-ml-1"
                aria-label="Mở/đóng sidebar điều hướng"
              />
              <Separator orientation="vertical" className="h-5" />
              {/* Breadcrumb slot — children có thể inject qua handle */}
              <div
                id="app-breadcrumb"
                className="flex min-w-0 flex-1 items-center"
                aria-label="Breadcrumb"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <NotificationBell />
            </div>
          </header>

          {/* ── Admin Preview Notice Banner ─────────────────────────────────── */}
          {isAdmin && (
            <div className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 backdrop-blur-md sm:px-6 dark:bg-amber-950/40">
              <div className="flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300">
                  <EyeIcon className="size-3.5" />
                </span>
                <span>
                  <strong>Chế độ xem trước dành cho Quản trị viên (Chỉ đọc)</strong>: Bạn đang xem giao diện với tư cách quản trị viên. Các tính năng nộp hồ sơ, đăng ký thi, thanh toán PayOS đã bị vô hiệu hóa để bảo vệ dữ liệu thí sinh.
                </span>
              </div>
              <Link
                to="/trang-quan-tri"
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-600 px-3.5 py-1 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-amber-700 cursor-pointer shrink-0"
              >
                <ShieldCheckIcon className="size-3.5" />
                Về Trang quản trị
              </Link>
            </div>
          )}

          {/* ── Page content ────────────────────────────────────────────────── */}
          <main className="flex min-w-0 flex-1 flex-col gap-6 p-4 sm:p-6 lg:p-8">
            {isNavigating ? (
              <ContentSkeleton />
            ) : (
              <Outlet context={{ isAdminPreview: isAdmin, user, candidateStatus }} />
            )}
          </main>
        </SidebarInset>
      </SidebarProvider>
    </NotificationProvider>
    </AuthBackGuard>
  );
}
