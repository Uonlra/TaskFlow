import type { Metadata } from "next";
import { Suspense } from "react";

import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";

export const metadata: Metadata = {
  title: "重置密码",
  robots: { index: false, follow: false },
};

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<p className="auth-form-message">正在准备重置表单…</p>}>
      <ResetPasswordForm />
    </Suspense>
  );
}
