import type { Profile } from "@/features/auth/types/profile.types";

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
};

export type AuthEnvelope = {
  user: AuthUser;
  profile: Profile;
  session: { expire?: string } | null;
};

export function isAuthEnvelope(value: unknown): value is AuthEnvelope {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<AuthEnvelope>;
  return Boolean(candidate.user?.id && candidate.profile && typeof candidate.profile === "object");
}
