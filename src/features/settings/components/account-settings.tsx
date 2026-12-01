"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { useAuth } from "@/features/auth/providers/auth-provider";
import type { ProfileFormValues } from "@/features/auth/types/profile.types";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";
import { useToast } from "@/shared/providers/toast-provider";

export function AccountSettings() {
  const auth = useAuth();
  return <AccountForm key={auth.user?.id ?? "guest"} auth={auth} />;
}

function AccountForm({ auth }: { auth: ReturnType<typeof useAuth> }) {
  const { profile, user, isProfileLoading, isLoading, saveProfile, signOut } = auth;
  const router = useRouter();
  const isDesktop = useDesktopRuntime();
  const { showToast } = useToast();
  const [draft, setDraft] = useState<Partial<ProfileFormValues>>({});
  const [feedback, setFeedback] = useState("");
  const [isSigningOut, setSigningOut] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const [failedAvatar, setFailedAvatar] = useState("");
  const savedName = profile?.fullName ?? user?.name ?? "";
  const savedAvatar = profile?.avatarUrl ?? "";
  const fullName = draft.fullName ?? savedName;
  const avatarUrl = draft.avatarUrl ?? savedAvatar;
  const email = profile?.email || user?.email;
  const displayName = savedName || email || "访客";
  const locked = !user || isLoading || isProfileLoading || isSaving || isSigningOut;
  const canSave =
    !locked && Boolean(fullName.trim()) && (fullName.trim() !== savedName || avatarUrl.trim() !== savedAvatar);

  function edit(field: keyof ProfileFormValues, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setFeedback("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setFeedback("");
    try {
      await saveProfile({ fullName: fullName.trim(), avatarUrl: avatarUrl.trim() });
      setDraft({});
      setFeedback("资料已保存");
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "资料保存失败，请重试。");
    } finally {
      setSaving(false);
    }
  }

  async function exitSession() {
    if (!user || isSaving || isProfileLoading || isSigningOut) return;
    setSigningOut(true);
    try {
      await signOut();
      showToast({ title: "已退出登录", tone: "success" });
      router.push(isDesktop ? "/tasks" : "/login");
    } catch (error) {
      showToast({
        title: "退出登录失败",
        description: error instanceof Error ? error.message : "请稍后再试。",
        tone: "error",
      });
    } finally {
      setSigningOut(false);
    }
  }

  if (isLoading)
    return (
      <p className="settings-note" role="status">
        正在加载账户资料…
      </p>
    );

  return (
    <div className="settings-account">
      <section className="settings-card" aria-label="账户资料">
        <div className="settings-account-identity">
          <div className="settings-account-avatar" aria-hidden="true">
            {savedAvatar && savedAvatar !== failedAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={savedAvatar} alt="" onError={() => setFailedAvatar(savedAvatar)} />
            ) : (
              Array.from(displayName)[0]?.toUpperCase()
            )}
          </div>
          <div>
            <h3>{displayName}</h3>
            {email && <p aria-label="账号邮箱">{email}</p>}
          </div>
        </div>
        {user ? (
          <form className="settings-profile-form" onSubmit={submit}>
            <label>
              <span>显示名称</span>
              <input
                autoComplete="nickname"
                name="fullName"
                value={fullName}
                required
                maxLength={128}
                disabled={locked}
                onChange={(event) => edit("fullName", event.target.value)}
              />
            </label>
            <label>
              <span>
                头像地址 <small>选填</small>
              </span>
              <input
                autoComplete="off"
                name="avatarUrl"
                type="text"
                inputMode="url"
                spellCheck={false}
                placeholder="https://…"
                value={avatarUrl}
                maxLength={2048}
                disabled={locked}
                onChange={(event) => edit("avatarUrl", event.target.value)}
              />
            </label>
            <div className="settings-actions">
              <button type="submit" className="settings-button is-primary" disabled={!canSave}>
                {isSaving || isProfileLoading ? "保存中…" : "保存资料"}
              </button>
              <span className="settings-note" role="status">
                {feedback}
              </span>
            </div>
          </form>
        ) : (
          <div className="settings-row settings-account-guest">
            <p>登录后可编辑姓名和头像。</p>
            <Link href="/login?next=%2Fsettings%3Fsection%3Daccount" className="settings-button is-primary">
              登录后编辑
            </Link>
          </div>
        )}
      </section>
      {user && (
        <section className="settings-card settings-row settings-account-session" aria-label="登录状态">
          <div>
            <h3>登录状态</h3>
            <p>已登录当前账户</p>
          </div>
          <button type="button" className="settings-button" disabled={locked} onClick={exitSession}>
            {isSigningOut ? "退出中…" : "退出登录"}
          </button>
        </section>
      )}
    </div>
  );
}
