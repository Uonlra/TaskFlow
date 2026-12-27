"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { Bot, ChevronLeft, ChevronRight, CircleHelp, Database, Monitor, SunMoon, UserRound } from "lucide-react";
import { assistantReturnQuery, readAssistantReturnHref } from "@/features/assistant-chat/assistant-navigation";
import { useAuth } from "@/features/auth/providers/auth-provider";
import { AccountSettings } from "@/features/settings/components/account-settings";
import { AppearanceSettings } from "@/features/settings/components/appearance-settings";
import { DesktopShortcutsPanel } from "@/features/settings/components/desktop-shortcuts-panel";
import { DesktopUpdatesPanel } from "@/features/settings/components/desktop-updates-panel";
import { DeepSeekSettings } from "@/features/settings/components/deepseek-settings";
import { WorkspaceSettings } from "@/features/settings/components/workspace-settings";
import { useTheme } from "@/features/settings/hooks/use-theme";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";

const categories = [
  { id: "account", label: "账户", icon: UserRound },
  { id: "appearance", label: "外观", icon: SunMoon },
  { id: "data", label: "工作区与数据", icon: Database },
  { id: "device", label: "桌面客户端", icon: Monitor },
  { id: "support", label: "帮助", icon: CircleHelp },
  { id: "assistant", label: "AI 助手", icon: Bot },
] as const;

const legacySections: Record<string, string> = {
  preferences: "appearance",
  integrations: "support",
  profile: "account",
};

export function SettingsClient() {
  const isDesktop = useDesktopRuntime();
  const theme = useTheme();
  const { user, profile, isLoading } = useAuth();
  const pathname = usePathname();
  const params = useSearchParams();
  const sectionParam = params.get("section") ?? "";
  const requested = legacySections[sectionParam] ?? sectionParam;
  const visible = categories.filter((item) => (isDesktop ? item.id !== "assistant" : item.id !== "device"));
  const selected = visible.find((item) => item.id === requested) ?? (isDesktop ? categories[2] : categories[0]);
  const showIndex = requested === "index" || (!isDesktop && !sectionParam);
  const nav = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(sectionParam);
  const lastCategory = useRef<string>(selected.id);

  function href(id: string) {
    const next = new URLSearchParams(params.toString());
    next.set("section", id);
    if (id !== "assistant") next.delete(assistantReturnQuery);
    return pathname + "?" + next.toString();
  }

  useEffect(() => {
    if (previous.current === sectionParam) return;
    previous.current = sectionParam;
    if (window.matchMedia("(max-width: 960px)").matches) {
      if (showIndex) {
        nav.current?.querySelector<HTMLAnchorElement>('[data-section="' + lastCategory.current + '"]')?.focus();
      } else {
        heading.current?.focus();
      }
    }
    if (!showIndex) lastCategory.current = selected.id;
  }, [sectionParam, selected.id, showIndex]);

  const summaries = {
    account: profile?.fullName || user?.email || (isDesktop ? "未登录" : "访客"),
    appearance: theme === "dark" ? "深色" : "浅色",
    data: isDesktop ? "本机工作区" : user ? "账号工作区" : "当前标签页",
    device: "快捷键与更新",
    support: "",
    assistant: "DeepSeek API Key",
  };
  const descriptions = {
    account: "管理你的个人资料和登录信息。",
    appearance: isDesktop ? "外观偏好保存在此客户端。" : "外观偏好保存在此浏览器。",
    data: isDesktop ? "管理此设备上的任务、云端连接与备份。" : "管理当前工作区的任务与备份。",
    device: "设置这台设备的快速记录快捷键，查看应用更新。",
    support: "",
    assistant: "",
  };

  return (
    <div className="settings-layout" data-index={showIndex}>
      <aside className="settings-sidebar">
        <nav className="settings-categories" aria-label="设置分类" ref={nav}>
          {visible.map(({ id, label, icon: Icon }) => (
            <Link
              key={id}
              href={href(id)}
              scroll={false}
              data-section={id}
              aria-current={selected.id === id ? "page" : undefined}
            >
              <Icon size={17} aria-hidden="true" />
              <span>{label}</span>
              <small>{summaries[id]}</small>
              <ChevronRight className="settings-chevron" size={15} aria-hidden="true" />
            </Link>
          ))}
        </nav>
      </aside>
      <section className="settings-content" aria-labelledby="settings-category-heading">
        <Link
          href={href("index")}
          className="settings-back"
          scroll={false}
          onClick={() => {
            lastCategory.current = selected.id;
          }}
        >
          <ChevronLeft size={16} aria-hidden="true" />
          设置
        </Link>
        <header className="settings-heading">
          <h2 id="settings-category-heading" ref={heading} tabIndex={-1}>
            {selected.label}
          </h2>
          {descriptions[selected.id] && <p>{descriptions[selected.id]}</p>}
        </header>
        <div hidden={selected.id !== "account"}>
          <AccountSettings />
        </div>
        {selected.id === "appearance" && <AppearanceSettings />}
        {selected.id === "data" && <WorkspaceSettings />}
        {selected.id === "device" && (
          <>
            <DesktopShortcutsPanel />
            <DesktopUpdatesPanel />
          </>
        )}
        {selected.id === "support" && <SettingsHelp isDesktop={isDesktop} />}
        {selected.id === "assistant" &&
          (user ? (
            <DeepSeekSettings
              key={user.id}
              accountId={user.id}
              returnHref={readAssistantReturnHref(params.get(assistantReturnQuery))}
            />
          ) : isLoading ? (
            <p role="status">正在读取登录状态…</p>
          ) : (
            <Link href="/login">登录后配置 AI 助手</Link>
          ))}
      </section>
    </div>
  );
}

function SettingsHelp({ isDesktop }: { isDesktop: boolean }) {
  return (
    <div className="settings-card settings-help">
      <details open>
        <summary>如何备份与还原任务？</summary>
        <p>
          在「工作区与数据」中导出任务 JSON。在任务页选择「还原备份」可保留原始任务 ID、创建时间和完成时间，已有同 ID
          的任务会跳过或提示冲突。选择「导入副本」会创建新任务，也可用于缺少原始信息的旧版备份。
        </p>
        <Link href="/tasks">前往任务页</Link>
      </details>
      <details>
        <summary>任务保存在哪里？</summary>
        <p>
          {isDesktop
            ? "任务加密保存在此设备。登录并连接云端账号后，点击「立即同步」可在本机与云端之间更新任务。断开后仍可使用本机任务。"
            : "登录后任务保存在账号中。访客任务保存在当前标签页，关闭前可先导出备份。"}
        </p>
      </details>
      <details>
        <summary>更换主题会影响其他设备吗？</summary>
        <p>你可以在「外观」中切换浅色或深色。选择只应用于当前浏览器或桌面客户端。</p>
      </details>
    </div>
  );
}
