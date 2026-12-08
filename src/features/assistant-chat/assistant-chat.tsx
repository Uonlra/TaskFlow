"use client";

import { AssistantChatTransport, useChatRuntime } from "@assistant-ui/ai-sdk";
import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  AuiIf,
  ComposerPrimitive,
  ErrorPrimitive,
  MessagePartPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
} from "@assistant-ui/react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/features/auth/providers/auth-provider";
import { ROUTES } from "@/shared/lib/constants/routes";

import styles from "./assistant-chat.module.css";
import { createAssistantSession, type AssistantSession, type CloudSyncStatus } from "./assistant-session";
import type { LocalSessionStatus } from "./local-session";
import { taskDraftToolName } from "./task-draft";
import { TaskDraftSessionContext, TaskDraftCards } from "./task-draft-card";
import { taskReferencePattern, type AssistantTaskReference } from "./task-references";

export function AssistantChat({ accountId, cloudEnabled }: { accountId: string; cloudEnabled: boolean }) {
  const { user, isLoading } = useAuth();
  const [load, setLoad] = useState({ revision: 0, preferCloud: false });
  if (isLoading) return <p role="status">正在加载会话…</p>;
  if (user?.id !== accountId) {
    return (
      <p>
        当前登录状态已变更。
        <button type="button" onClick={() => window.location.reload()}>
          刷新页面
        </button>
      </p>
    );
  }

  return (
    <AssistantChatLoader
      key={load.revision}
      accountId={accountId}
      cloudEnabled={cloudEnabled}
      preferCloud={load.preferCloud}
      onReload={(preferCloud) => setLoad(({ revision }) => ({ revision: revision + 1, preferCloud }))}
    />
  );
}

function AssistantChatLoader({
  accountId,
  cloudEnabled,
  preferCloud,
  onReload,
}: {
  accountId: string;
  cloudEnabled: boolean;
  preferCloud: boolean;
  onReload: (preferCloud: boolean) => void;
}) {
  const [session, setSession] = useState<AssistantSession>();
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>(cloudEnabled ? "syncing" : "local");
  useEffect(() => {
    const controller = new AbortController();
    const next = createAssistantSession(accountId, cloudEnabled, (status) => {
      if (!controller.signal.aborted) setCloudStatus(status);
    });
    void next.connect(preferCloud, controller.signal).then(() => {
      if (!controller.signal.aborted) setSession(next);
    });
    return () => controller.abort();
  }, [accountId, cloudEnabled, preferCloud]);

  if (!session) return <p role="status">正在加载会话…</p>;
  return <AssistantChatSession accountId={accountId} session={session} cloudStatus={cloudStatus} onReload={onReload} />;
}

const cloudLabels: Record<CloudSyncStatus, string> = {
  local: "对话和草稿保存在此浏览器",
  syncing: "正在同步对话和草稿…",
  synced: "对话和草稿已同步到此账号",
  offline: "云端暂时不可用，当前改动保存在此浏览器",
  conflict: "云端已有更新。本机改动已保留，暂停同步。",
};

function AssistantChatSession({
  accountId,
  session,
  cloudStatus,
  onReload,
}: {
  accountId: string;
  session: AssistantSession;
  cloudStatus: CloudSyncStatus;
  onReload: (preferCloud: boolean) => void;
}) {
  const [storageStatus, setStorageStatus] = useState<LocalSessionStatus>(session.initialStatus);
  const [initialMessages] = useState(() => session.initialMessages);
  const [{ transport, setIncludeTasks }] = useState(() => {
    let includeTasks = false;
    return {
      transport: new AssistantChatTransport({
        api: "/api/assistant-chat",
        body: () => ({
          accountId,
          includeTasks,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
        prepareSendMessagesRequest: ({ body, id, messages, trigger, messageId, requestMetadata }) => {
          setStorageStatus(session.saveMessages(messages));
          return { body: { ...body, id, messages, trigger, messageId, metadata: requestMetadata } };
        },
      }),
      setIncludeTasks(checked: boolean) {
        includeTasks = checked;
      },
    };
  });
  const runtime = useChatRuntime({
    transport,
    messages: initialMessages,
    onFinish: ({ messages }) => setStorageStatus(session.saveMessages(messages)),
  });

  async function clearSession() {
    const location = cloudStatus === "local" ? "此浏览器" : "此账号";
    if (!window.confirm(`清空${location}的对话和草稿？已保存的任务会保留。`)) return;
    const status = await session.clear();
    if (status === "available") onReload(false);
    else setStorageStatus(status);
  }

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <div className={styles.sessionBar}>
        <span role="status">{cloudLabels[cloudStatus]}</span>
        {cloudStatus === "offline" && (
          <button type="button" onClick={() => onReload(false)}>
            重试同步
          </button>
        )}
        {cloudStatus === "conflict" && (
          <button
            type="button"
            onClick={() => {
              if (window.confirm("载入云端版本并舍弃此浏览器里尚未同步的对话和草稿？")) onReload(true);
            }}
          >
            载入云端版本
          </button>
        )}
        <AuiIf condition={(state) => !state.thread.isEmpty && !state.thread.isRunning}>
          <button type="button" onClick={clearSession} disabled={cloudStatus === "conflict"}>
            清空对话
          </button>
        </AuiIf>
      </div>
      {storageStatus !== "available" && (
        <p role="status" className={styles.storageNotice}>
          {storageStatus === "changed"
            ? "此账号的对话已在其他标签页更新。当前标签页的后续编辑无法在刷新后恢复。"
            : "浏览器暂时无法保存会话。当前标签页的编辑可能无法在刷新后恢复。"}
        </p>
      )}
      <ThreadPrimitive.Root className={styles.thread}>
        <ThreadPrimitive.Viewport className={styles.viewport} data-lenis-prevent>
          <AuiIf condition={(state) => state.thread.isEmpty}>
            <div className={styles.empty}>
              <h2>想从哪件事开始？</h2>
              <p>可以安排待办的优先级，也可以把计划拆成可编辑的任务草稿。</p>
            </div>
          </AuiIf>
          <TaskDraftSessionContext value={{ accountId, session, setStorageStatus }}>
            <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
          </TaskDraftSessionContext>
        </ThreadPrimitive.Viewport>
        <label className={styles.taskContext}>
          <input type="checkbox" onChange={(event) => setIncludeTasks(event.currentTarget.checked)} />
          将待办任务摘要发给 DeepSeek，用于安排优先级和日程
        </label>
        <ComposerPrimitive.Root className={styles.composer}>
          <ComposerPrimitive.Input aria-label="消息" placeholder="输入消息…" maxLength={8000} />
          <AuiIf condition={(state) => state.thread.isRunning}>
            <ComposerPrimitive.Cancel>停止</ComposerPrimitive.Cancel>
          </AuiIf>
          <AuiIf condition={(state) => !state.thread.isRunning}>
            <ComposerPrimitive.Send>发送</ComposerPrimitive.Send>
          </AuiIf>
        </ComposerPrimitive.Root>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

function UserMessage() {
  return (
    <MessagePrimitive.Root className={styles.user}>
      <MessagePrimitive.Parts />
    </MessagePrimitive.Root>
  );
}

function AssistantMessage() {
  return (
    <MessagePrimitive.Root className={styles.reply}>
      <MessagePrimitive.Parts
        components={{ Text: AssistantMessageText, tools: { by_name: { [taskDraftToolName]: TaskDraftCards } } }}
      />
      <MessagePrimitive.Error>
        <ErrorPrimitive.Root role="alert" className={styles.error}>
          <ErrorPrimitive.Message />
        </ErrorPrimitive.Root>
      </MessagePrimitive.Error>
      <ActionBarPrimitive.Root hideWhenRunning>
        <ActionBarPrimitive.Reload className={styles.retry}>重新生成</ActionBarPrimitive.Reload>
      </ActionBarPrimitive.Root>
    </MessagePrimitive.Root>
  );
}

function AssistantMessageText() {
  const text = useAuiState(({ part }) => (part.type === "text" ? part.text : ""));
  const references = useAuiState(({ message }) => message.metadata.custom.taskReferences) as
    readonly AssistantTaskReference[] | undefined;

  // A model update may end in the middle of a reference marker.
  const visibleText = text.replace(/\[\[(?:t|ta|tas|task|task:\d*\]?)?$/, "");
  return (
    <p>
      {visibleText.split(taskReferencePattern).map((segment, index) => {
        if (index % 2 === 0) return segment;

        const task = references?.[Number(segment) - 1];
        return task ? (
          <Link
            key={index}
            className={styles.taskLink}
            href={`${ROUTES.tasks}/${encodeURIComponent(task.id)}`}
            prefetch={false}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`打开任务：${task.title}（新标签页）`}
          >
            打开任务
          </Link>
        ) : null;
      })}
      <MessagePartPrimitive.InProgress>
        <span aria-hidden="true"> ●</span>
      </MessagePartPrimitive.InProgress>
    </p>
  );
}
