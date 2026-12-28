"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, CircleCheck } from "lucide-react";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { useAuthEmailDraft } from "@/features/auth/components/auth-email-draft";
import { AuthFormShell } from "@/features/auth/components/auth-form-shell";
import { AuthInput } from "@/features/auth/components/auth-input";
import { useAuthAccountLookup } from "@/features/auth/hooks/use-auth-account-lookup";
import { useAuth } from "@/features/auth/providers/auth-provider";
import { loginSchema, type LoginFormValues } from "@/features/auth/schemas/login-schema";
import { isAuthEnvelope } from "@/features/auth/types/auth.types";
import { getAuthReturnPath } from "@/features/auth/utils/get-auth-return-path";
import { useTaskStore } from "@/features/tasks/store/task-store";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";
import { apiFetch } from "@/shared/lib/api/client";
import { apiBaseUrl } from "@/shared/lib/api/runtime";
import { hasAppwritePublicEnv } from "@/shared/lib/appwrite/env";

export function LoginForm() {
  const isDesktop = useDesktopRuntime();
  const params = useSearchParams();
  const nextPath = getAuthReturnPath(params.get("next"));
  const reason = params.get("reason");
  const defaultDescription = isDesktop ? "本地使用无需登录。登录后可在设置中连接云端。" : "登录后继续你的任务计划。";
  const confirmation =
    reason === "registered"
      ? "账号已创建，登录后即可进入工作台。"
      : reason === "password-reset"
        ? "密码已重置，请使用新密码登录。"
        : null;
  const { applyAuthEnvelope } = useAuth();
  const emailDraft = useAuthEmailDraft();
  const [error, setError] = useState("");
  const [signedInAccount, setSignedInAccount] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const {
    register,
    getValues,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    mode: "onTouched",
    defaultValues: { email: emailDraft?.email ?? "", password: "" },
  });
  const email = useWatch({ control, name: "email" });
  const accountStatus = useAuthAccountLookup(signedInAccount ? "" : email);
  const busy = isSubmitting || Boolean(signedInAccount);
  const registerLink = {
    href: `/register?next=${encodeURIComponent(nextPath)}`,
    prefetch: isDesktop ? false : undefined,
    onNavigate: carryEmail,
  };

  function carryEmail() {
    emailDraft?.setEmail(getValues("email"));
  }

  async function migrateAndContinue(accountId: string) {
    setRetrying(true);
    try {
      if (!isDesktop) await useTaskStore.getState().migrateGuestTasksForAccount(accountId);
      window.location.replace(nextPath);
    } catch (cause) {
      setError(cause instanceof Error && !(cause instanceof TypeError) ? cause.message : "请检查网络连接后重试。");
    } finally {
      setRetrying(false);
    }
  }

  async function onSubmit(values: LoginFormValues) {
    if (signedInAccount) return;
    setError("");
    try {
      if (!hasAppwritePublicEnv) throw new Error("服务尚未配置，暂时无法登录。");
      const response = await apiFetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.message || "登录失败，请稍后再试。");
      if (!isAuthEnvelope(payload)) throw new Error("登录状态未能确认，请重试。");
      await applyAuthEnvelope(payload);
      setSignedInAccount(payload.user.id);
      await migrateAndContinue(payload.user.id);
    } catch (cause) {
      const message =
        cause instanceof Error && !(cause instanceof TypeError) ? cause.message : "连接失败，请检查网络后重试。";
      setError(message);
    }
  }

  if (signedInAccount && error) {
    return (
      <AuthFormShell
        title="已登录"
        description="访客任务尚未全部迁移。你可以重试，或先进入工作台。"
        footer={<a href={nextPath}>进入工作台</a>}
      >
        <div className="auth-form">
          <p className="auth-error" role="alert">
            {error}
          </p>
          <button
            className="auth-submit"
            type="button"
            onClick={() => void migrateAndContinue(signedInAccount)}
            disabled={retrying || isSubmitting}
            aria-busy={retrying}
          >
            {retrying ? "正在迁移…" : "重试迁移"}
          </button>
        </div>
      </AuthFormShell>
    );
  }

  return (
    <AuthFormShell
      title="欢迎回来"
      description={
        confirmation ? (
          <span className="auth-confirmation" role="status">
            <CircleCheck size={17} aria-hidden="true" />
            {confirmation}
          </span>
        ) : (
          defaultDescription
        )
      }
      footer={
        <>
          还没有账号？ <Link {...registerLink}>立即注册</Link>
        </>
      }
    >
      <form
        className="auth-form"
        method="post"
        noValidate
        onChange={error ? () => setError("") : undefined}
        onSubmit={handleSubmit(onSubmit)}
      >
        <AuthInput
          label="邮箱"
          type="email"
          autoComplete="username"
          placeholder="you@example.com"
          registration={register("email")}
          error={errors.email?.message}
          supportingContent={
            accountStatus === "available" ? (
              <>
                首次使用？<Link {...registerLink}>用此邮箱注册</Link>
              </>
            ) : undefined
          }
        />
        <AuthInput
          label="密码"
          labelAction={
            isDesktop ? (
              <a
                className="auth-forgot-password"
                href={`${apiBaseUrl}/forgot-password`}
                target="_blank"
                rel="noopener noreferrer"
              >
                忘记密码？
              </a>
            ) : (
              <Link className="auth-forgot-password" href="/forgot-password" onNavigate={carryEmail}>
                忘记密码？
              </Link>
            )
          }
          type="password"
          autoComplete="current-password"
          placeholder="输入你的密码"
          registration={register("password")}
          error={errors.password?.message}
        />
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <button className="auth-submit" type="submit" disabled={busy} aria-busy={busy}>
          {signedInAccount ? "正在进入工作台…" : isSubmitting ? "正在登录…" : "登录"}
          {!busy && <ArrowRight size={18} aria-hidden="true" />}
        </button>
      </form>
    </AuthFormShell>
  );
}
