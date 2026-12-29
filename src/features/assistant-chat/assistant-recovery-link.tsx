"use client";

import Link from "next/link";
import { deepSeekPlatformHref, type AssistantErrorCode } from "./assistant-errors";
import type { AssistantSettingsLink } from "./assistant-navigation";

export function AssistantRecoveryLink({
  code,
  next,
  settingsLink,
}: {
  code: AssistantErrorCode;
  next: string;
  settingsLink?: AssistantSettingsLink;
}) {
  if (code === "login_required") {
    return <Link href={`/login?${new URLSearchParams({ next })}`}>重新登录</Link>;
  }
  if (code === "account_changed") {
    return (
      <button type="button" onClick={() => window.location.reload()}>
        刷新页面
      </button>
    );
  }
  if (code === "balance_insufficient") {
    return (
      <a href={deepSeekPlatformHref} target="_blank" rel="noopener noreferrer">
        前往 DeepSeek 充值
      </a>
    );
  }
  if (settingsLink && ["key_missing", "key_invalid", "key_unreadable"].includes(code)) {
    return (
      <Link {...settingsLink} prefetch={false}>
        {code === "key_missing" ? "配置 DeepSeek Key" : "更新 DeepSeek Key"}
      </Link>
    );
  }
  return null;
}
