"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { AuthFormShell } from "@/features/auth/components/auth-form-shell";
import { AuthInput } from "@/features/auth/components/auth-input";
import { recoveryPasswordSchema, recoveryTokenSchema } from "@/features/auth/schemas/recovery-schema";
import { apiFetch } from "@/shared/lib/api/client";

type RecoveryPassword = z.infer<typeof recoveryPasswordSchema>;

export function ResetPasswordForm() {
  const params = useSearchParams();
  const token = recoveryTokenSchema.safeParse({
    userId: params.get("userId"),
    secret: params.get("secret"),
  });
  const [status, setStatus] = useState<"ready" | "invalid" | "success">("ready");
  const [error, setError] = useState("");
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<RecoveryPassword>({ resolver: zodResolver(recoveryPasswordSchema) });

  async function onSubmit(values: RecoveryPassword) {
    if (!token.success) return;
    setError("");
    try {
      const response = await apiFetch("/api/auth/recovery", {
        method: "PUT",
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...token.data, ...values }),
      });
      if (response.ok) {
        reset();
        setStatus("success");
        return;
      }

      const payload = (await response.json().catch(() => null)) as { code?: string; message?: string } | null;
      if (payload?.code === "invalid_recovery_link") {
        reset();
        setStatus("invalid");
        return;
      }
      setError(payload?.message || "密码重置失败，请稍后再试。");
    } catch {
      setError("连接失败，请检查网络后重试。");
    }
  }

  if (status === "success") {
    return (
      <AuthFormShell title="密码已重置" description="现在可以用新密码登录。" footer={null}>
        <Link className="auth-submit" href="/login?reason=password-reset" prefetch={false}>
          返回登录
        </Link>
      </AuthFormShell>
    );
  }

  if (!token.success || status === "invalid") {
    return (
      <AuthFormShell
        title="重置链接已失效"
        description="链接可能不完整、已过期或已使用。"
        footer={
          <Link href="/login" prefetch={false}>
            返回登录
          </Link>
        }
      >
        <Link className="auth-submit" href="/forgot-password" prefetch={false}>
          重新申请链接
        </Link>
      </AuthFormShell>
    );
  }

  return (
    <AuthFormShell
      title="重置密码"
      description="请输入至少 8 位的新密码。"
      footer={
        <Link href="/forgot-password" prefetch={false}>
          重新申请链接
        </Link>
      }
    >
      <form className="auth-form" method="post" noValidate onSubmit={handleSubmit(onSubmit)}>
        <AuthInput
          label="新密码"
          type="password"
          autoComplete="new-password"
          placeholder="输入新密码"
          registration={register("password")}
          error={errors.password?.message}
        />
        <AuthInput
          label="确认新密码"
          type="password"
          autoComplete="new-password"
          placeholder="再次输入新密码"
          registration={register("confirmPassword")}
          error={errors.confirmPassword?.message}
        />
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <button className="auth-submit" type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
          {isSubmitting ? "正在重置…" : "重置密码"}
        </button>
      </form>
    </AuthFormShell>
  );
}
