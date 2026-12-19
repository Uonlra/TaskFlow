"use client";

import Link from "next/link";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";
import { useEffect, useState } from "react";
import { useAuth } from "@/features/auth/providers/auth-provider";
import { useTaskStore } from "@/features/tasks/store/task-store";
import { getDesktopBridge, type SyncHistoryEntry } from "@/shared/lib/desktop/bridge";
import { DesktopSyncButton } from "@/features/tasks/components/desktop-sync-button";
import type { SyncDownloadIssue } from "@/features/tasks/types/task-sync.types";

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
      {workspace && workspace.accountId === user?.id && bridge.syncQueue?.history ? (
        <SyncHistory key={workspace.accountId} accountId={workspace.accountId} />
      ) : null}
      {workspace && workspace.accountId === user?.id && bridge.syncQueue?.downloadIssues ? (
        <SyncDownloadIssues key={workspace.accountId} accountId={workspace.accountId} />
      ) : null}
      {error ? (
        <p className="settings-note" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

const issueLabels: Record<SyncDownloadIssue["reason"], string> = {
  invalid: "云端数据格式或演进历史有误",
  too_large: "单条记录超过同步容量",
  unavailable: "暂时无法在此账户读取",
};

function SyncDownloadIssues({ accountId }: { accountId: string }) {
  const [issues, setIssues] = useState<SyncDownloadIssue[]>([]);
  useEffect(() => {
    let generation = 0;
    const reload = () => {
      const id = ++generation;
      void getDesktopBridge()
        ?.syncQueue.downloadIssues?.({ accountId })
        .then((rows) => {
          if (generation === id) setIssues(rows);
        })
        .catch(() => undefined);
    };
    reload();
    window.addEventListener("taskflow:tasks-refreshed", reload);
    return () => {
      generation++;
      window.removeEventListener("taskflow:tasks-refreshed", reload);
    };
  }, [accountId]);
  if (!issues.length) return null;
  return (
    <details className="settings-note">
      <summary>{issues.length} 条云端记录待修复</summary>
      <p>其他任务可继续同步。请按编号核对云端记录，修复后点击「立即同步」重读。</p>
      <ul>
        {issues.slice(0, 20).map(({ taskId, reason }) => (
          <li key={taskId}>
            <code>{taskId}</code> · {issueLabels[reason]}
          </li>
        ))}
      </ul>
      {issues.length > 20 ? <p>仅显示优先重读的 20 条记录。</p> : null}
    </details>
  );
}

function SyncHistory({ accountId }: { accountId: string }) {
  const [entries, setEntries] = useState<SyncHistoryEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function showHistory(id?: number) {
    const queue = getDesktopBridge()?.syncQueue;
    if (!queue?.history || !queue.restoreHistory) return;
    setBusy(true);
    setMessage("");
    try {
      if (id === undefined) setEntries(await queue.history({ accountId }));
      else {
        await queue.restoreHistory({ accountId, id });
        await useTaskStore.getState().syncTasks(accountId);
        setMessage("已恢复为独立任务，原任务保持不变。");
      }
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "无法访问历史版本。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button
        className="settings-button"
        type="button"
        disabled={busy}
        onClick={() => (entries ? setEntries(null) : void showHistory())}
      >
        {entries ? "收起同步冲突历史" : "查看同步冲突历史"}
      </button>
      {message ? (
        <p className="settings-note" role="status">
          {message}
        </p>
      ) : null}
      {entries?.length === 0 ? <p className="settings-note">本机没有已处理的冲突。</p> : null}
      {entries?.map(({ id, source, savedAt, task }) => (
        <details key={id} className="settings-note">
          <summary>
            {new Date(savedAt).toLocaleString("zh-CN")} · {source === "local" ? "本地" : "云端"} · {task.title}
            {task.deletedAt ? "（已删除）" : ""}
          </summary>
          <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{task.description || "无说明"}</p>
          <p>
            优先级 · {{ high: "高", medium: "中", low: "低" }[task.priority]}　计划日 · {task.plannedDate || "无"}
            　截止日 · {task.dueDate || "无"}　标签 · {task.tags.join("、") || "无"}
          </p>
          <button className="settings-button" type="button" disabled={busy} onClick={() => void showHistory(id)}>
            恢复为副本
          </button>
        </details>
      ))}
    </div>
  );
}
