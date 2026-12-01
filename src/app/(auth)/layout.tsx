import "@/styles/auth.css";

import type { ReactNode } from "react";

import { AuthExhibitionShell } from "@/features/auth/components/auth-exhibition-shell";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <AuthExhibitionShell>{children}</AuthExhibitionShell>;
}
