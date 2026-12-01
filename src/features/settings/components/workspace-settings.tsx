"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Download } from "lucide-react";
import { useAuth } from "@/features/auth/providers/auth-provider";
import { DesktopWorkspacePanel } from "@/features/settings/components/desktop-workspace-panel";
import { readGuestTasks, useTaskStore } from "@/features/tasks/store/task-store";
import { exportWorkspaceTasks } from "@/features/tasks/utils/download-task-backup";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";

export function WorkspaceSettings() {
  const { user, profile, isLoading } = useAuth();
  const desktop = useDesktopRuntime();
  const name = profile?.fullName || user?.name || user?.email;
  return (
    <>
      {desktop ? (
        <DesktopWorkspacePanel key={user?.id ?? "local"} />
      ) : (
        <section className="settings-card" aria-label="当前工作区">
          <h2>当前工作区</h2>
          <div className="settings-row">
            <div>
              <h3>{isLoading ? "正在读取工作区…" : user ? `${name}的个人工作区` : "访客工作区"}</h3>
              {!isLoading && (
                <p>{user ? "任务保存在账号中，可在其他设备登录后查看。" : "任务保存在当前标签页，关闭后会清除。"}</p>
              )}
            </div>
            {!isLoading && <span className="settings-badge">{user ? "云端账号" : "当前标签页"}</span>}
          </div>
        </section>
      )}
      <TaskBackup
        key={`${desktop}:${user?.id ?? "guest"}`}
        userId={user?.id}
        desktop={desktop}
        authLoading={isLoading}
      />
    </>
  );
}

function GuestTaskCount() {
  const count = useSyncExternalStore(
    useTaskStore.subscribe,
    () => readGuestTasks().length,
    () => 0,
  );
  return <>全部 {count} 项任务</>;
}

function TaskBackup({ userId, desktop, authLoading }: { userId?: string; desktop: boolean; authLoading: boolean }) {
  const [exporting, setExporting] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const exportTasks = async () => {
    if (request.current || authLoading) return;
    const controller = new AbortController();
    request.current = controller;
    setExporting(true);
    setFeedback(null);
    try {
      const count = await exportWorkspaceTasks(userId, controller.signal);
      if (!controller.signal.aborted) setFeedback({ message: `已生成包含 ${count} 项任务的 JSON 备份。` });
    } catch (error) {
      if (!controller.signal.aborted)
        setFeedback({ message: error instanceof Error ? error.message : "无法导出任务，请重试。", error: true });
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setExporting(false);
    }
  };
  const scope = desktop ? "本机工作区" : userId ? "账号工作区" : "当前标签页";
  return (
    <section className="settings-card" aria-label="任务备份">
      <h2>任务备份</h2>
      <div className="settings-row">
        <div>
          <h3>导出工作区任务</h3>
          <p>
            {authLoading ? (
              "正在确认任务来源…"
            ) : (
              <>
                {scope} · {desktop || userId ? "全部任务" : <GuestTaskCount />} · JSON 格式
              </>
            )}
          </p>
        </div>
        <button type="button" className="settings-button" onClick={exportTasks} disabled={exporting || authLoading}>
          <Download size={16} aria-hidden="true" />
          {exporting ? "正在导出…" : "导出备份"}
        </button>
      </div>
      {feedback && (
        <p className="settings-note" role={feedback.error ? "alert" : "status"}>
          {feedback.message}
        </p>
      )}
    </section>
  );
}
