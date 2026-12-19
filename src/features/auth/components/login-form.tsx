"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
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
  const defaultDescription = isDesktop ? "本地使用无需登录。登录后可在设置中连接云端。" : "登录后，继续你的任务计划。";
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
    defaultValues: { email: emailDraft?.email ?? "", password: "" },
  });
  const email = useWatch({ control, name: "email" });
  const accountStatus = useAuthAccountLookup(email);

  async function syncAndContinue(accountId: string) {
    setRetrying(true);
    try {
      await useTaskStore.getState().syncTasks(accountId);
      const { error: syncError } = useTaskStore.getState();
      if (syncError) {
        setError(`账号已登录，任务暂时未能同步。 ${syncError}`);
        return;
      }
      window.location.replace(nextPath);
    } catch {
      setError("账号已登录，任务暂时未能同步。请重试。");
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
      applyAuthEnvelope(payload);
      setSignedInAccount(payload.user.id);
      await syncAndContinue(payload.user.id);
    } catch (cause) {
      const message =
        cause instanceof Error && !(cause instanceof TypeError) ? cause.message : "连接失败，请检查网络后重试。";
      setError(message);
    }
  }

  return (
    <AuthFormShell
      title="欢迎回来"
      description={
        reason === "registered"
          ? "账号已创建，登录后即可进入工作台。"
          : reason === "password-reset"
            ? "密码已重置，请使用新密码登录。"
            : defaultDescription
      }
      footer={
        <>
          还没有账号？{" "}
          <Link
            href={`/register?next=${encodeURIComponent(nextPath)}`}
            onNavigate={() => emailDraft?.setEmail(getValues("email"))}
          >
            立即注册
          </Link>
        </>
      }
    >
      <form className="auth-form" noValidate onSubmit={handleSubmit(onSubmit)}>
        <AuthInput
          label="邮箱"
          type="email"
          autoComplete="username"
          placeholder="you@example.com"
          registration={register("email")}
          error={errors.email?.message}
          supportingContent={accountStatus === "available" ? "若为首次使用，请先注册账号。" : undefined}
          reserveFeedback
          feedbackLive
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
              <Link
                className="auth-forgot-password"
                href="/forgot-password"
                onNavigate={() => emailDraft?.setEmail(getValues("email"))}
              >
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
        {signedInAccount && error ? (
          <>
            <button
              className="auth-submit"
              type="button"
              onClick={() => void syncAndContinue(signedInAccount)}
              disabled={retrying || isSubmitting}
              aria-busy={retrying}
            >
              {retrying ? "正在同步…" : "重试同步"}
            </button>
            <a href={nextPath}>进入工作台</a>
          </>
        ) : (
          <button
            className="auth-submit"
            type="submit"
            disabled={isSubmitting || Boolean(signedInAccount)}
            aria-busy={isSubmitting}
          >
            {signedInAccount ? "正在进入工作台…" : isSubmitting ? "正在登录…" : "登录"}
          </button>
        )}
      </form>
    </AuthFormShell>
  );
}
