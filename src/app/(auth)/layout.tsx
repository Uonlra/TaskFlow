import "@/styles/auth.css";

import type { ReactNode } from "react";
import { redirect } from "next/navigation";

import { AuthExhibitionShell } from "@/features/auth/components/auth-exhibition-shell";
import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const auth = await getCurrentAuthEnvelope();
  if (auth?.user) {
    redirect("/dashboard");
  }

  return <AuthExhibitionShell>{children}</AuthExhibitionShell>;
}
