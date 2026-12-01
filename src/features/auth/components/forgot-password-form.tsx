"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { useAuthEmailDraft } from "@/features/auth/components/auth-email-draft";
import { AuthFormShell } from "@/features/auth/components/auth-form-shell";
import { AuthInput } from "@/features/auth/components/auth-input";
import { recoveryEmailSchema } from "@/features/auth/schemas/recovery-schema";
import { ApiRequestError, requestJson } from "@/shared/lib/api/client";

type RecoveryEmail = z.infer<typeof recoveryEmailSchema>;

export function ForgotPasswordForm() {
  const emailDraft = useAuthEmailDraft();
  const [error, setError] = useState("");
  const [requested, setRequested] = useState(false);
  const {
    register,
    getValues,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RecoveryEmail>({
    resolver: zodResolver(recoveryEmailSchema),
    defaultValues: { email: emailDraft?.email ?? "" },
  });

  async function onSubmit(values: RecoveryEmail) {
    setError("");
    setRequested(false);
    try {
      await requestJson("/api/auth/recovery", { method: "POST", body: values });
      setRequested(true);
    } catch (cause) {
      setError(cause instanceof ApiRequestError ? cause.message : "连接失败，请检查网络后重试。");
    }
  }

  return (
    <AuthFormShell
      title="找回密码"
      description="输入你的账号邮箱，我们会发送密码重置链接。"
      footer={
        <Link href="/login" onNavigate={() => emailDraft?.setEmail(getValues("email"))}>
          返回登录
        </Link>
      }
    >
      <form className="auth-form" method="post" noValidate onSubmit={handleSubmit(onSubmit)}>
        <AuthInput
          label="邮箱"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          registration={register("email")}
          error={errors.email?.message}
        />
        {requested && (
          <p className="auth-form-message" role="status">
            如果该邮箱关联账号，你将收到重置邮件。请检查收件箱和垃圾邮件。
          </p>
        )}
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <button className="auth-submit" type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
          {isSubmitting ? "正在发送…" : "发送重置邮件"}
        </button>
      </form>
    </AuthFormShell>
  );
}
