"use client";

import Link from "next/link";
import { deepSeekPlatformHref, type AssistantErrorCode } from "./assistant-errors";

export function AssistantRecoveryLink({
  code,
  next,
  keySettingsHref,
}: {
  code: AssistantErrorCode;
  next: string;
  keySettingsHref?: string;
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
  if (keySettingsHref && ["key_missing", "key_invalid", "key_unreadable"].includes(code)) {
    return (
      <Link href={keySettingsHref} prefetch={false}>
        {code === "key_missing" ? "配置 DeepSeek Key" : "更新 DeepSeek Key"}
      </Link>
    );
  }
  return null;
}
