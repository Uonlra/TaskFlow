import type { ReactNode } from "react";

import { AuthEmailDraftProvider } from "@/features/auth/components/auth-email-draft";
import { AuthNotebook } from "@/features/auth/components/auth-notebook";
import { BrandMark } from "@/shared/components/layout/brand-mark";

export function AuthExhibitionShell({ children }: { children: ReactNode }) {
  return (
    <main className="auth-page">
      <div className="auth-frame">
        <div className="auth-brand">
          <BrandMark />
          U&apos;s Task
        </div>
        <aside className="auth-showcase" aria-label="工作台示例">
          <div className="auth-intro">
            <p className="auth-intro-title">个人任务工作台</p>
            <p className="auth-intro-description">把待办、日程和进度放在同一页。</p>
          </div>
          <AuthNotebook />
        </aside>
        <section className="auth-form-panel">
          <AuthEmailDraftProvider>{children}</AuthEmailDraftProvider>
        </section>
      </div>
    </main>
  );
}
