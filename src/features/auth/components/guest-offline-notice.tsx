"use client";

import { CloudOff, LogIn } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";

import { WorkspaceLoginLink } from "@/features/auth/components/auth-workspace-links";
import { useAuth } from "@/features/auth/providers/auth-provider";
import { isGuestWorkspaceRoute } from "@/features/auth/utils/get-auth-return-path";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";

export function GuestOfflineNotice() {
  const isDesktop = useDesktopRuntime();
  const pathname = usePathname();
  const { user, isLoading } = useAuth();

  if (isLoading || user || !isGuestWorkspaceRoute(pathname)) {
    return null;
  }

  return (
    <div className="guest-offline-notice" role="status" aria-label="访客数据保存状态">
      <div className="guest-offline-notice__message">
        <span className="guest-offline-notice__icon" aria-hidden="true">
          <CloudOff size={17} strokeWidth={1.8} />
        </span>
        <p>
          <strong>{isDesktop ? "本地工作区" : "离线访客模式"}</strong>
          <span>
            {isDesktop
              ? "任务已加密保存在此设备，关闭应用后仍可恢复。"
              : "数据临时保存在当前浏览器，关闭后将无法恢复。"}
          </span>
        </p>
      </div>
      {isDesktop ? (
        <Link className="guest-offline-notice__action" href="/settings">
          <LogIn size={16} strokeWidth={1.8} aria-hidden="true" />
          云同步设置（可选）
        </Link>
      ) : (
        <Suspense>
          <WorkspaceLoginLink className="guest-offline-notice__action">
            <LogIn size={16} strokeWidth={1.8} aria-hidden="true" />
            登录并同步
          </WorkspaceLoginLink>
        </Suspense>
      )}
    </div>
  );
}
