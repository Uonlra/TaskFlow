import "@/styles/settings.css";
import "@/styles/settings-profile.css";

import { Suspense } from "react";
import { SettingsClient } from "@/features/settings/components/settings-client";
import type { Metadata } from "next";
import { PageContainer } from "@/shared/components/layout/page-container";
import { PageToolbar } from "@/shared/components/layout/page-toolbar";

export const metadata: Metadata = { title: "设置" };

export default function SettingsPage() {
  return (
    <PageContainer>
      <PageToolbar
        accessibleTitle="设置"
        className="settings-toolbar"
        context={
          <strong className="settings-page-title" aria-hidden="true">
            设置
          </strong>
        }
      />
      <Suspense fallback={<p className="settings-note">正在加载设置…</p>}>
        <SettingsClient />
      </Suspense>
    </PageContainer>
  );
}
