import type { ReactNode } from "react";
import { redirect } from "next/navigation";

import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";

export async function SignedOut({ children }: { children: ReactNode }) {
  const auth = await getCurrentAuthEnvelope();
  if (auth?.user) {
    redirect("/dashboard");
  }

  return children;
}
