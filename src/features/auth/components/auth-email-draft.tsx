"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

const AuthEmailDraftContext = createContext<{
  email: string;
  setEmail: (email: string) => void;
} | null>(null);

export function AuthEmailDraftProvider({ children }: { children: ReactNode }) {
  const [email, setEmail] = useState("");

  return <AuthEmailDraftContext.Provider value={{ email, setEmail }}>{children}</AuthEmailDraftContext.Provider>;
}

export function useAuthEmailDraft() {
  return useContext(AuthEmailDraftContext);
}
