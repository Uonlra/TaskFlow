"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ComponentProps } from "react";

import { getAuthReturnPath, isGuestWorkspaceRoute } from "@/features/auth/utils/get-auth-return-path";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";

export function WorkspaceLoginLink(props: Pick<ComponentProps<typeof Link>, "children" | "className" | "role">) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const next = query ? `${pathname}?${query}` : pathname;

  return <Link {...props} href={`/login?next=${encodeURIComponent(next)}`} prefetch={false} />;
}

export function BackToWorkspaceLink() {
  const isDesktop = useDesktopRuntime();
  const next = getAuthReturnPath(useSearchParams().get("next"));
  const pathname = next.split(/[?#]/, 1)[0].replace(/\/$/, "");
  const href = isGuestWorkspaceRoute(pathname) || (isDesktop && pathname === "/settings") ? next : "/dashboard";

  return (
    <Link className="auth-workspace-link" href={href} prefetch={false}>
      <ArrowLeft size={15} aria-hidden="true" />
      返回工作台
    </Link>
  );
}
