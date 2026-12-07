"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ApiRequestError, requestJson } from "@/shared/lib/api/client";
import type { DesktopAssistantBridge } from "@/shared/lib/desktop/assistant-bridge";
import { assistantAccountHeader } from "./draft-contract";
import { clearPendingTaskConfirmation } from "./pending-task-confirmation";
import { TaskAssistantPanel } from "./task-assistant-panel";
import styles from "./task-assistant-panel.module.css";

type PanelContext = { accountId: string; modelEnabled: boolean };
const subscribeToPreload = () => () => {};
const readPreload = () => window.taskflowAssistantPanel;
const serverPreload = () => null;

export function DesktopAssistant() {
  const bridge = useSyncExternalStore<DesktopAssistantBridge | null | undefined>(
    subscribeToPreload,
    readPreload,
    serverPreload,
  );
  const [context, setContext] = useState<PanelContext | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [sessionVersion, setSessionVersion] = useState(0);

  useEffect(() => {
    if (!bridge) return;
    let active: AbortController | undefined;
    async function refresh() {
      if (!bridge) return;
      active?.abort();
      const controller = new AbortController();
      active = controller;
      const { signal } = controller;
      try {
        const { accountId, syncEnabled } = await bridge.getContext();
        if (signal.aborted) return;
        const online = syncEnabled && navigator.onLine;
        setFailed(false);
        setContext((previous) => ({
          accountId,
          modelEnabled: online && previous?.accountId === accountId && previous.modelEnabled,
        }));
        if (!online) return;
        const result = await requestJson<{ enabled: boolean; accountId?: string }>("/api/assistant/availability", {
          cache: "no-store",
          headers: { [assistantAccountHeader]: accountId },
          signal,
        }).catch(() => null);
        if (!signal.aborted)
          setContext({ accountId, modelEnabled: result?.enabled === true && result.accountId === accountId });
      } catch {
        if (!signal.aborted) {
          setFailed(true);
          setContext(null);
        }
      }
    }

    void refresh();
    const unsubscribe = bridge.onContextChanged(() => {
      // Signing out or pausing sync can retain the same local account id.
      clearPendingTaskConfirmation();
      setSessionVersion((current) => current + 1);
      setContext(null);
      void refresh();
    });
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      active?.abort();
      unsubscribe();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, [bridge, retry]);

  if (!context || !bridge) {
    return (
      <main className={styles.standaloneStatus}>
        <h1>AI 助手</h1>
        {failed ? (
          <>
            <p role="alert">无法读取本地工作区。</p>
            <button type="button" className={styles.secondary} onClick={() => setRetry(retry + 1)}>
              重试
            </button>
            <button type="button" className={styles.secondary} onClick={() => bridge?.hide()}>
              收起
            </button>
          </>
        ) : (
          <p role="status">{bridge === undefined ? "请从桌面应用的助手气泡打开。" : "正在读取桌面工作区…"}</p>
        )}
      </main>
    );
  }

  const { accountId, modelEnabled } = context;
  return (
    <TaskAssistantPanel
      key={sessionVersion + ":" + accountId}
      accountId={accountId}
      open
      onClose={() => bridge.hide()}
      onSearch={(query, page) => bridge.searchTasks(accountId, query, page)}
      onCreate={async (values, key) => {
        const result = await bridge.saveTask(accountId, values, key);
        if ("id" in result) return result.id;
        throw new ApiRequestError(result.message, result.status, result.taskId);
      }}
      onReload={async () => true}
      desktop={{
        modelEnabled,
        openTask: (taskId) => bridge.openTask(accountId, taskId),
        generate: async (text, timeZone, signal) => {
          const current = await bridge.getContext();
          if (!current.syncEnabled || current.accountId !== accountId || !navigator.onLine) {
            throw new ApiRequestError("当前工作区的模型服务不可用，可手动填写。", 403);
          }
          return requestJson("/api/assistant/task-draft", {
            method: "POST",
            body: { text, timeZone },
            headers: { [assistantAccountHeader]: accountId },
            signal,
          });
        },
      }}
    />
  );
}
