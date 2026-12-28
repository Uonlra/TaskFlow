import { Suspense, type ReactNode } from "react";

import { AuthEmailDraftProvider } from "@/features/auth/components/auth-email-draft";
import { AuthNotebook } from "@/features/auth/components/auth-notebook";
import { BackToWorkspaceLink } from "@/features/auth/components/auth-workspace-links";
import { BrandMark } from "@/shared/components/layout/brand-mark";

export function AuthExhibitionShell({ children }: { children: ReactNode }) {
  return (
    <main className="auth-page">
      <div className="auth-frame">
        <section className="auth-form-panel">
          <AuthEmailDraftProvider>{children}</AuthEmailDraftProvider>
        </section>
        <div className="auth-masthead">
          <div className="auth-brand">
            <BrandMark />
            U&apos;s Task
          </div>
          <Suspense>
            <BackToWorkspaceLink />
          </Suspense>
        </div>
        <aside className="auth-showcase" aria-label="工作台示例">
          <div className="auth-intro">
            <p className="auth-intro-title">
              <span>今天</span>，先做哪一件？
            </p>
            <p className="auth-intro-description">在一处查看待办、日程和进度。</p>
          </div>
          <AuthNotebook />
        </aside>
      </div>
    </main>
  );
}
