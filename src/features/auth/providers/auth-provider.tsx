"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { isAuthEnvelope, type AuthEnvelope, type AuthUser } from "@/features/auth/types/auth.types";
import { clearPendingTaskConfirmation } from "@/features/assistant/pending-task-confirmation";
import type { Profile, ProfileFormValues } from "@/features/auth/types/profile.types";
import { apiFetch } from "@/shared/lib/api/client";
import { hasAppwritePublicEnv } from "@/shared/lib/appwrite/env";
import { useTaskStore } from "@/features/tasks/store/task-store";
import { getDesktopBridge, isDesktopRuntime } from "@/shared/lib/desktop/bridge";

type AuthContextValue = {
  user: AuthUser | null;
  session: AuthEnvelope["session"];
  profile: Profile | null;
  isLoading: boolean;
  isProfileLoading: boolean;
  isConfigured: boolean;
  isAuthenticated: boolean;
  applyAuthEnvelope: (envelope: AuthEnvelope) => void;
  signOut: () => Promise<void>;
  saveProfile: (values: ProfileFormValues) => Promise<Profile | null>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const hydrateGuestTasks = useTaskStore((state) => state.hydrateGuestTasks);
  const syncTasks = useTaskStore((state) => state.syncTasks);
  const [session, setSession] = useState<AuthEnvelope["session"]>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isLoading, setIsLoading] = useState(hasAppwritePublicEnv);
  const [isProfileLoading, setIsProfileLoading] = useState(false);

  useEffect(() => {
    if (!hasAppwritePublicEnv) {
      hydrateGuestTasks();
      return;
    }

    let mounted = true;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 4000);

    async function restoreLocalOrGuestAuth() {
      const stored = await readDesktopAuthEnvelope();
      if (!mounted) return;

      setSession(stored?.session ?? null);
      setUser(stored?.user ?? null);
      setProfile(stored?.profile ?? null);
      if (stored) void syncTasks(stored.user.id);
      else hydrateGuestTasks();
    }

    void (async () => {
      try {
        if (isDesktopRuntime()) {
          const stored = await readDesktopAuthEnvelope();
          await syncTasks(stored?.user.id);
          if (!mounted || !stored) return;
          setSession(stored.session ?? null);
          setUser(stored.user);
          setProfile(stored.profile);
          return;
        }
        const response = await apiFetch("/api/auth/me", { cache: "no-store", signal: controller.signal });

        if (!mounted) return;

        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            setSession(null);
            setUser(null);
            setProfile(null);
            hydrateGuestTasks();
          } else {
            await restoreLocalOrGuestAuth();
          }
          return;
        }

        const payload = (await response.json()) as AuthEnvelope;
        if (!mounted) return;
        setSession(payload.session ?? null);
        setUser(payload.user);
        setProfile(payload.profile);
      } catch {
        if (mounted) await restoreLocalOrGuestAuth();
      } finally {
        window.clearTimeout(timeoutId);
        if (mounted) setIsLoading(false);
      }
    })();

    return () => {
      mounted = false;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [hydrateGuestTasks, syncTasks]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      profile,
      isLoading,
      isProfileLoading,
      isConfigured: hasAppwritePublicEnv,
      isAuthenticated: Boolean(user),
      applyAuthEnvelope: (envelope) => {
        if (user && user.id !== envelope.user.id) clearPendingTaskConfirmation();
        setSession(envelope.session ?? null);
        setUser(envelope.user);
        setProfile(envelope.profile);
        void getDesktopBridge()
          ?.auth.set(envelope)
          .catch(() => undefined);
      },
      signOut: async () => {
        clearPendingTaskConfirmation();
        if (isDesktopRuntime()) {
          await getDesktopBridge()!.auth.clear();
          setSession(null);
          setUser(null);
          setProfile(null);
          hydrateGuestTasks();
          void apiFetch("/api/auth/logout", { method: "POST", signal: AbortSignal.timeout(4000) }).catch(
            () => undefined,
          );
          return;
        }
        try {
          if (hasAppwritePublicEnv) {
            await apiFetch("/api/auth/logout", { method: "POST" });
          }
        } finally {
          setSession(null);
          setUser(null);
          setProfile(null);
          hydrateGuestTasks();
        }
      },
      saveProfile: async (values) => {
        if (!hasAppwritePublicEnv || !user) {
          throw new Error("请先登录后再保存资料。");
        }

        setIsProfileLoading(true);
        try {
          const response = await apiFetch("/api/profile", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(values),
          });
          const payload = (await response.json().catch(() => null)) as { profile?: Profile; message?: string } | null;

          if (!response.ok || !payload?.profile) {
            throw new Error(payload?.message || "资料保存失败。");
          }

          const savedProfile = payload.profile;
          setProfile(savedProfile);
          setUser((current) =>
            current ? { ...current, name: savedProfile.fullName, email: savedProfile.email } : current,
          );
          return savedProfile;
        } finally {
          setIsProfileLoading(false);
        }
      },
    }),
    [hydrateGuestTasks, isLoading, isProfileLoading, profile, session, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

async function readDesktopAuthEnvelope(): Promise<AuthEnvelope | null> {
  if (!isDesktopRuntime()) return null;

  try {
    const value = await getDesktopBridge()?.auth.get();
    return isAuthEnvelope(value) ? value : null;
  } catch {
    return null;
  }
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth 必须在 AuthProvider 内部使用。");
  return context;
}
