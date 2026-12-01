"use client";

import { Check, ListChecks, Moon, Sun } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useAuth } from "@/features/auth/providers/auth-provider";
import { saveTheme, useTheme, type Theme } from "@/features/settings/hooks/use-theme";

const themes = [
  { value: "light", label: "浅色", icon: Sun },
  { value: "dark", label: "深色", icon: Moon },
] as const;

export function AppearanceSettings() {
  const { isAuthenticated, isLoading } = useAuth();
  const currentTheme = useTheme();
  const [feedback, setFeedback] = useState("");

  function choose(theme: Theme) {
    if (!isAuthenticated) return;
    const persisted = saveTheme(theme);
    setFeedback(persisted ? "主题已保存到此设备。" : "主题已应用到当前窗口。此设备暂时无法保存偏好。");
  }

  return (
    <section className="settings-card settings-appearance" aria-labelledby="settings-theme-heading">
      <header className="settings-appearance-head">
        <h3 id="settings-theme-heading">界面主题</h3>
        <p>选择后立即应用到当前设备。</p>
      </header>
      <div className="settings-theme-choices" role="group" aria-labelledby="settings-theme-heading">
        {themes.map(({ value, label, icon: Icon }) => (
          <button
            type="button"
            className="settings-theme-choice"
            key={value}
            aria-pressed={currentTheme === value}
            aria-label={label + "主题"}
            disabled={!isAuthenticated || isLoading}
            onClick={() => choose(value)}
          >
            <span className="settings-theme-preview" data-preview={value} aria-hidden="true">
              <span className="settings-theme-preview-heading">
                <ListChecks size={14} />
                我的任务
              </span>
              <span className="settings-theme-preview-task">
                <span className="settings-theme-task-check">
                  <Check size={9} />
                </span>
                <span>梳理本周需求</span>
                <em>完成</em>
              </span>
              <span className="settings-theme-preview-task is-overdue">
                <span className="settings-theme-task-check" />
                <span>校对周报初稿</span>
                <em>逾期</em>
              </span>
            </span>
            <span className="settings-theme-choice-label">
              <Icon size={16} aria-hidden="true" />
              {label}
              <span className="settings-theme-choice-tick" aria-hidden="true">
                {currentTheme === value && <Check size={12} />}
              </span>
            </span>
          </button>
        ))}
      </div>
      {!isAuthenticated && !isLoading && (
        <div className="settings-row settings-theme-gate">
          <span>登录后可切换主题。</span>
          <Link className="settings-button" href="/login?next=%2Fsettings%3Fsection%3Dappearance">
            前往登录
          </Link>
        </div>
      )}
      <p className="settings-note settings-theme-result" role="status">
        {feedback}
      </p>
    </section>
  );
}
