"use client";

import Link from "next/link";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";
import { useEffect, useState } from "react";
import { useAuth } from "@/features/auth/providers/auth-provider";
import { useTaskStore } from "@/features/tasks/store/task-store";
import { getDesktopBridge } from "@/shared/lib/desktop/bridge";
import { DesktopSyncButton } from "@/features/tasks/components/desktop-sync-button";

export function DesktopWorkspacePanel() {
  const isDesktop = useDesktopRuntime();
  const { user, session, profile } = useAuth();
  const syncTasks = useTaskStore((state) => state.syncTasks);
  const cloudBusy = useTaskStore((state) => state.isCloudSyncing);
  const [workspace, setWorkspace] = useState<{ accountId: string; syncEnabled: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getDesktopBridge()
      ?.workspace.get()
      .then((value) => {
        if (active) setWorkspace(value);
      })
      .catch(() => {
        if (active) setError("无法读取本地工作区。");
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

  const bridge = isDesktop ? getDesktopBridge() : null;
  if (!bridge) return null;
  const connected = Boolean(user && workspace?.syncEnabled && workspace.accountId === user.id);
  const switchingAccount = Boolean(
    user && workspace && workspace.accountId !== "local:device" && workspace.accountId !== user.id,
  );
  let connectionLabel = "仅本机";
  if (!workspace) connectionLabel = error ? "状态未知" : "正在读取…";
  else if (connected) connectionLabel = "已连接云端";
  else if (switchingAccount) connectionLabel = "其他账号工作区";

  const toggleSync = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!connected && (!user || !profile)) throw new Error("请先登录云端账户。");
      if (!connected) await bridge.auth.set({ user, session, profile });
      const next = connected ? await bridge.workspace.pause() : await bridge.workspace.connect();
      setWorkspace(next);
      await syncTasks(user?.id);
    } catch (error) {
      setError(error instanceof Error ? error.message : "无法更新同步设置。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-card" aria-label="本地存储与云同步" data-auth-gate-bypass>
      <h2>当前工作区</h2>
      <div className="settings-row">
        <div>
          <h3>本机工作区</h3>
          <p>任务加密保存在此设备，离线或退出登录后仍可编辑。</p>
        </div>
        <span className="settings-badge">{connectionLabel}</span>
      </div>
      <div className="settings-row">
        <div>
          <h3>云端同步</h3>
          <p>
            {connected
              ? `已连接 ${profile?.fullName || user?.email} 的账号。点击「立即同步」可更新此设备和云端的任务。`
              : switchingAccount
                ? "切换后使用当前账号的工作区。原账号的任务仍保存在此设备，连接原账号后可重新打开。"
                : !user
                  ? "登录云端账号后，可连接并手动同步本机任务。"
                  : workspace?.accountId === "local:device"
                    ? "连接后，本机任务归入当前账号。点击「立即同步」时才会上传或下载。"
                    : "连接当前账号后可手动同步本机任务。"}
          </p>
        </div>
        <div className="settings-actions">
          {user ? (
            <button
              type="button"
              className="settings-button"
              onClick={() => void toggleSync()}
              disabled={busy || cloudBusy || !workspace}
            >
              {busy
                ? "正在处理…"
                : connected
                  ? "断开云端连接"
                  : switchingAccount
                    ? "切换并连接当前账户"
                    : "连接云端账户"}
            </button>
          ) : (
            <Link className="settings-button" href="/settings?section=account">
              前往账户
            </Link>
          )}
          {connected ? <DesktopSyncButton className="settings-button is-primary" disabled={busy} /> : null}
        </div>
      </div>
      {error ? (
        <p className="settings-note" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
