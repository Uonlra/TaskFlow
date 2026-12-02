"use client";

import { ChevronDown, LogOut } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";
import { useAuth } from "@/features/auth/providers/auth-provider";

export function AppTopbar() {
  const isDesktop = useDesktopRuntime();
  const router = useRouter();
  const pathname = usePathname();
  const { user, profile, isAuthenticated, signOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const loginHref = `/login?next=${encodeURIComponent(pathname)}`;

  const handleSignOut = async () => {
    await signOut();
    router.push(isDesktop ? "/tasks" : "/login");
  };
  const displayName = profile?.fullName || user?.email || (isDesktop ? "本地工作区" : "访客");
  const avatarContent = profile?.avatarUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={profile.avatarUrl} alt={displayName || "头像"} />
  ) : (
    <span>{(displayName || "访").slice(0, 1).toUpperCase()}</span>
  );

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, [menuOpen]);

  return (
    <div
      className="dashboard-sidebar-account"
      ref={accountRef}
      onKeyDown={(event) => {
        if (event.key === "Escape" && menuOpen) {
          setMenuOpen(false);
          triggerRef.current?.focus();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="dashboard-sidebar-account__trigger"
        aria-label={menuOpen ? "关闭账号菜单" : "打开账号菜单"}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        aria-controls={menuOpen ? menuId : undefined}
        onClick={() => setMenuOpen((current) => !current)}
      >
        <span className="dashboard-avatar">{avatarContent}</span>
        <span className="dashboard-sidebar-account__copy">
          <strong title={displayName}>{displayName}</strong>
          <small>{isAuthenticated ? "账号已连接" : isDesktop ? "已保存在此设备" : "访客工作区"}</small>
        </span>
        <ChevronDown className="dashboard-sidebar-account__chevron" aria-hidden="true" size={16} />
      </button>
      {menuOpen ? (
        <div
          id={menuId}
          className="dashboard-avatar-menu__panel dashboard-sidebar-account__panel"
          role="menu"
          aria-label="账号菜单"
        >
          <p className="dashboard-avatar-menu__name">{displayName}</p>
          {isAuthenticated ? (
            <button type="button" role="menuitem" onClick={handleSignOut}>
              <LogOut aria-hidden="true" size={16} />
              退出登录
            </button>
          ) : (
            <a href={loginHref} role="menuitem" data-auth-gate-bypass>
              登录
            </a>
          )}
        </div>
      ) : null}
    </div>
  );
}
