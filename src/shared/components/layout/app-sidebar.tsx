"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";

import { AppTopbar } from "@/shared/components/layout/app-topbar";
import { BrandMark } from "@/shared/components/layout/brand-mark";
import { NavigationIcon } from "@/shared/components/layout/navigation-icon";
import { SidebarTaskPulse } from "@/shared/components/layout/sidebar-task-pulse";
import {
  appAssistantNavigation,
  appNavigation,
  appSettingsNavigation,
  isAppNavigationActive,
} from "@/shared/lib/constants/navigation";

type AppSidebarProps = {
  collapsed: boolean;
  onToggle: () => void;
  showAssistant?: boolean;
};

type SidebarItem = (typeof appNavigation)[number] | typeof appSettingsNavigation | typeof appAssistantNavigation;

function SidebarLinkLabel({ anchor }: { anchor: HTMLAnchorElement }) {
  const labelRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const label = labelRef.current;
    const sidebar = label?.parentElement;
    if (!label || !sidebar) return;

    // Keep the label outside the scrollable navigation so the rail cannot clip it.
    const positionLabel = () => {
      const bounds = anchor.getBoundingClientRect();
      const center = bounds.top + bounds.height / 2;
      const nav = anchor.closest("nav")?.getBoundingClientRect();
      label.hidden = !bounds.height || Boolean(nav && (center < nav.top || center > nav.bottom));
      label.style.top = `${center - sidebar.getBoundingClientRect().top}px`;
    };

    positionLabel();
    sidebar.addEventListener("scroll", positionLabel, true);
    window.addEventListener("resize", positionLabel);
    return () => {
      sidebar.removeEventListener("scroll", positionLabel, true);
      window.removeEventListener("resize", positionLabel);
    };
  }, [anchor]);

  return (
    <span ref={labelRef} className="dashboard-sidebar-tooltip" aria-hidden="true">
      {anchor.getAttribute("aria-label")}
    </span>
  );
}

export function AppSidebar({ collapsed, onToggle, showAssistant }: AppSidebarProps) {
  const pathname = usePathname();
  const [hoveredLink, setHoveredLink] = useState<HTMLAnchorElement | null>(null);
  const [focusedLink, setFocusedLink] = useState<HTMLAnchorElement | null>(null);
  const labelAnchor = hoveredLink ?? focusedLink;
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const toggleLabel = collapsed ? "展开侧边栏" : "收起侧边栏";

  function renderLink(item: SidebarItem) {
    const isActive = isAppNavigationActive(pathname, item.href);
    const classes = ["dashboard-sidebar-link"];
    if (item === appSettingsNavigation) classes.push("dashboard-sidebar-settings");
    if (isActive) classes.push("dashboard-sidebar-link--active");

    return (
      <Link
        key={item.href}
        href={item.href}
        aria-label={item.label}
        aria-current={isActive ? "page" : undefined}
        className={classes.join(" ")}
        onPointerEnter={(event) => {
          if (collapsed && event.pointerType !== "touch") setHoveredLink(event.currentTarget);
        }}
        onPointerLeave={() => setHoveredLink(null)}
        onFocus={(event) => {
          if (collapsed && event.currentTarget.matches(":focus-visible")) setFocusedLink(event.currentTarget);
        }}
        onBlur={() => setFocusedLink(null)}
      >
        <span className={`dashboard-sidebar-link__icon dashboard-sidebar-link__icon--${item.icon}`}>
          <NavigationIcon name={item.icon} />
        </span>
        <span className="dashboard-sidebar-link__copy">
          <span className="dashboard-sidebar-link__label">{item.label}</span>
        </span>
      </Link>
    );
  }

  return (
    <aside className="dashboard-sidebar" aria-label="主导航" data-lenis-prevent-wheel={!collapsed || undefined}>
      <div className="dashboard-sidebar-head">
        <div className="dashboard-brand-lockup">
          <BrandMark className="dashboard-brand-mark" />
          <span className="dashboard-brand-copy">
            <span className="dashboard-brand">U&apos;s Task</span>
            <span className="dashboard-brand-tagline">Personal workspace</span>
          </span>
        </div>
        <button
          type="button"
          className="dashboard-sidebar-collapse"
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={!collapsed}
          onClick={onToggle}
        >
          <ToggleIcon className="dashboard-sidebar-collapse__icon" aria-hidden="true" size={18} strokeWidth={1.8} />
        </button>
      </div>

      <nav className="dashboard-sidebar-nav" aria-label="主导航" data-lenis-prevent-wheel={collapsed || undefined}>
        {appNavigation.map(renderLink)}
        {showAssistant && renderLink(appAssistantNavigation)}
      </nav>

      <SidebarTaskPulse />

      <div className="dashboard-sidebar-footer" role="group" aria-label="账户与偏好">
        {renderLink(appSettingsNavigation)}
        <AppTopbar />
      </div>
      {collapsed && labelAnchor && <SidebarLinkLabel anchor={labelAnchor} />}
    </aside>
  );
}
