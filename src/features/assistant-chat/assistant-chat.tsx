"use client";

import { AssistantChatTransport, useChatRuntime } from "@assistant-ui/ai-sdk";
import { AssistantRuntimeProvider, ThreadPrimitive, useAuiState } from "@assistant-ui/react";
import { History, MessageSquarePlus } from "lucide-react";
import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";

import { useAuth } from "@/features/auth/providers/auth-provider";
import { ROUTES } from "@/shared/lib/constants/routes";

import styles from "./assistant-chat.module.css";
import { assistantRequestError, fetchFocus } from "./assistant-client";
import { AssistantComposer } from "./assistant-composer";
import { AssistantHeading, AssistantLoading, SettingsButton } from "./assistant-elements";
import {
  assistantErrorPayload,
  parseAssistantRuntimeError,
  readAssistantErrorCode,
  type AssistantErrorCode,
} from "./assistant-errors";
import {
  AssistantMessage,
  FailedMessageContext,
  UserEditComposer,
  UserMessage,
  type FailedMessage,
} from "./assistant-messages";
import { settingsLinkForThread, takeSettingsReturn, type AssistantSettingsLink } from "./assistant-navigation";
import {
  createAssistantSession,
  type AssistantSession,
  type CloudSyncStatus,
  type SyncDecision,
} from "./assistant-session";
import { assistantComposerStorage } from "./composer-storage";
import { threadTitle, type ThreadAction } from "./conversation-history";
import { cloudLabels, ConversationHistoryDialog, RecentConversations } from "./conversation-history-dialog";
import { messagesForTransport } from "./conversation-window";
import {
  EvolutionFollowUpContext,
  EvolutionSummaryPending,
  type EvolutionFollowUpAction,
} from "./evolution-summary-card";
import { restoreEvolutionFilters, type EvolutionSummaryCardData } from "./evolution-summary-card-data";
import { restoreGuestDraft } from "./guest-draft";
import type { LocalSessionStatus } from "./local-session";
import { originalThreadId, type AssistantSessionSnapshot } from "./session-snapshot";
import { observeAssistantSession } from "./session-sync";
import { describeContext, TaskContextDialog, taskContextBody, type TaskContext } from "./task-context-dialog";
import { taskDraftToolName } from "./task-draft";
import { TaskDraftSessionContext } from "./task-draft-card";
import { buildTaskDiscussionHref, type FocusedAssistantTask } from "./task-focus";

export type AssistantChatProps = {
  accountId: string;
  cloudEnabled: boolean;
  canSend: boolean;
  keyLoading?: boolean;
  keyError?: string | null;
  onRetryKey?: () => void;
  focusedTask?: FocusedAssistantTask;
  resume?: string;
};

export function AssistantChat(props: AssistantChatProps) {
  const { user, isLoading } = useAuth();
  const [load, setLoad] = useState({ revision: 0, preferCloud: false });
  if (isLoading) return <AssistantLoading />;
  if (user?.id !== props.accountId) {
    return (
      <p className={styles.notice}>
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
      {...props}
      preferCloud={load.preferCloud}
      onReload={(preferCloud) => setLoad(({ revision }) => ({ revision: revision + 1, preferCloud }))}
    />
  );
}

type LoaderProps = AssistantChatProps & { preferCloud: boolean; onReload: (preferCloud: boolean) => void };

function AssistantChatLoader(props: LoaderProps) {
  const { accountId, cloudEnabled, preferCloud, resume } = props;
  const requestedTaskId = props.focusedTask?.id;
  const [session, setSession] = useState<AssistantSession>();
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>(cloudEnabled ? "syncing" : "local");
  const [storageStatus, setStorageStatus] = useState<LocalSessionStatus>("available");
  const [, refresh] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    const controller = new AbortController();
    const next = createAssistantSession(accountId, cloudEnabled, (status) => {
      if (!controller.signal.aborted) setCloudStatus(status);
    });
    void next.connect(preferCloud, controller.signal).then(() => {
      if (controller.signal.aborted) return;
      const returnId = takeSettingsReturn(accountId, requestedTaskId);
      if (
        !resume &&
        returnId &&
        next.readSnapshot().history?.some((thread) => thread.id === returnId && thread.topicTaskId === requestedTaskId)
      ) {
        next.viewThread(returnId);
      }
      let status = resume ? restoreGuestDraft(resume, accountId, next, requestedTaskId) : undefined;
      if (!status && requestedTaskId && next.readSnapshot().topicTaskId !== requestedTaskId) {
        status = next.changeThread({
          type: "discuss",
          taskId: requestedTaskId,
          keepDraft: Boolean(assistantComposerStorage(accountId, next.threadId).read("draft")),
        });
      }
      setStorageStatus(status ?? next.initialStatus);
      setSession(next);
    });
    return () => controller.abort();
  }, [accountId, cloudEnabled, preferCloud, requestedTaskId, resume]);
  if (!session) return <AssistantLoading />;
  return (
    <AssistantChatThread
      key={session.threadId}
      {...props}
      session={session}
      cloudStatus={cloudStatus}
      storageStatus={storageStatus}
      setStorageStatus={setStorageStatus}
      refresh={refresh}
    />
  );
}

type SessionProps = LoaderProps & {
  session: AssistantSession;
  cloudStatus: CloudSyncStatus;
  storageStatus: LocalSessionStatus;
  setStorageStatus: (status: LocalSessionStatus) => void;
  refresh: () => void;
};

function AssistantChatThread(props: SessionProps) {
  const { session, focusedTask } = props;
  const [context, setContext] = useState<TaskContext>(() => ({
    task: session.readSnapshot().topicTaskId === focusedTask?.id ? focusedTask : undefined,
  }));
  const [historyOpen, setHistoryOpen] = useState(false);
  return (
    <AssistantChatSession
      key={session.messageVersion}
      {...props}
      context={context}
      setContext={setContext}
      historyOpen={historyOpen}
      setHistoryOpen={setHistoryOpen}
    />
  );
}

function AssistantChatSession(
  props: SessionProps & {
    context: TaskContext;
    setContext: (value: TaskContext) => void;
    historyOpen: boolean;
    setHistoryOpen: (open: boolean) => void;
  },
) {
  const {
    accountId,
    canSend,
    focusedTask,
    session,
    setStorageStatus,
    refresh,
    context,
    setContext,
    historyOpen,
    setHistoryOpen,
  } = props;
  const threadId = session.threadId;
  const [initialMessages] = useState(() => session.initialMessages);
  const [composerStorage] = useState(() => assistantComposerStorage(accountId, threadId));
  const [failedMessage, setFailedMessage] = useState<FailedMessage | undefined>(() => {
    const id = initialMessages.findLast(({ role }) => role === "user")?.id;
    if (!id) return;
    const stored = composerStorage.read("failed-message");
    if (stored === id) return { id, code: "message_failed" };
    try {
      const value = JSON.parse(stored);
      const code = readAssistantErrorCode(value?.code);
      if (value?.id === id && code) return { id, code, shared: value.shared === true };
    } catch {
      // Old or unavailable storage can leave no recovery marker.
    }
  });
  const requestError = useRef<AssistantErrorCode | undefined>(undefined);
  const retrying = useRef(false);

  const composerInput = useRef<HTMLTextAreaElement>(null);
  const [contextDialog, setContextDialog] = useState<{
    initial: TaskContext;
    followUp?: boolean;
    chooseBacklog?: boolean;
  }>();
  const [readingEvolution, setReadingEvolution] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [followUpError, setFollowUpError] = useState<string>();
  const prepareRequest = useRef<AbortController | null>(null);
  const sendDisabled = !canSend || preparing;

  const [{ transport, setRequestContext }] = useState(() => {
    let selection = context;
    return {
      transport: new AssistantChatTransport({
        api: "/api/assistant-chat",
        body: () => ({ accountId, ...taskContextBody(selection) }),
        prepareSendMessagesRequest: ({ body, messages }) => {
          const window = messagesForTransport(body?.compareBranchId ? messages.slice(-1) : messages);
          if (!window.length) throw new Error(JSON.stringify(assistantErrorPayload("invalid_request")));
          setFailedMessage(undefined);
          composerStorage.write("failed-message", "");
          setReadingEvolution(Boolean(body?.focusedEvolutionTaskId));
          setStorageStatus(session.saveMessages(messages, threadId));
          return { body: { ...body, messages: window } };
        },
      }),
      setRequestContext: (value: TaskContext) => {
        selection = value;
      },
    };
  });

  function updateContext(next: TaskContext) {
    setRequestContext(next);
    setContext(next);
  }

  const runtime = useChatRuntime({
    transport,
    throttle: 45,
    messages: initialMessages,
    isSendDisabled: sendDisabled,
    onError: (error) => {
      requestError.current = parseAssistantRuntimeError(error);
    },
    onFinish: ({ messages, isAbort, isError, isDisconnect, finishReason }) => {
      setReadingEvolution(false);
      // On early cancel assistant-ui moves the unacknowledged prompt back to an empty composer.
      // The SDK finish callback still includes that prompt in its copy of the transcript.
      const last = messages.at(-1);
      const restored =
        isAbort &&
        last?.role === "user" &&
        !runtime.thread.getState().messages.some(({ id }) => id === last.id) &&
        composer.getState().text === last.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
      const hasReply =
        last?.role === "assistant" &&
        last.parts.some(
          (part) =>
            (part.type === "text" && part.text.trim()) ||
            (part.type === `tool-${taskDraftToolName}` &&
              (part.state === "output-available" || part.state === "output-error")),
        );
      const discardLast = restored || (last?.role === "assistant" && !hasReply);
      setStorageStatus(session.saveMessages(discardLast ? messages.slice(0, -1) : messages, threadId));
      const interrupted = isDisconnect || finishReason === "interrupted";
      const id =
        !isAbort && (isError || interrupted || !hasReply)
          ? messages.findLast(({ role }) => role === "user")?.id
          : undefined;
      const code: AssistantErrorCode =
        requestError.current ??
        (interrupted ? "connection_interrupted" : !hasReply && !isError ? "empty_reply" : "message_failed");
      const failure = id ? { id, code, shared: Boolean(describeContext(context)) } : undefined;
      requestError.current = undefined;
      setFailedMessage(failure);
      composerStorage.write("failed-message", failure ? JSON.stringify(failure) : "");
      if (!failure && context.evolution?.compareBranchId !== undefined) updateContext({ task: context.task });
    },
  });
  const composer = runtime.thread.composer;
  const canApply = useEffectEvent((incoming?: AssistantSessionSnapshot): SyncDecision => {
    if (
      preparing ||
      contextDialog ||
      runtime.thread.getState().isRunning ||
      document.querySelector("[data-assistant-edit]")
    ) {
      return false;
    }
    if (!incoming) return true;
    const text = composer.getState().text;
    if (text && composerStorage.read("draft") !== text && !composerStorage.write("draft", text)) return false;
    if ((incoming.id ?? originalThreadId) !== threadId) {
      // A tab-local prompt or an explicit task discussion must not move to another conversation.
      if (
        text ||
        context.task ||
        context.backlog?.length ||
        (focusedTask && session.readSnapshot().topicTaskId === focusedTask.id)
      ) {
        return incoming.history?.some(({ id }) => id === threadId) ? "keep-thread" : false;
      }
    }
    return true;
  });
  useEffect(() => observeAssistantSession(session, (next) => canApply(next), refresh), [session, refresh]);

  useEffect(() => {
    const saved = composerStorage.read("draft");
    if (saved) composer.setText(saved);
    return composer.unstable_on("textChange", ({ text, origin }) => {
      // The runtime resets its composer when the user leaves the conversation.
      if (origin === "reset" || origin === "external") return;
      if (!composerStorage.write("draft", text)) setStorageStatus("unavailable");
    });
  }, [composer, composerStorage, setStorageStatus]);

  async function retryFailedMessage() {
    if (!failedMessage || retrying.current || sendDisabled || runtime.thread.getState().isRunning) return;
    retrying.current = true;
    try {
      await runtime.thread.startRun({ parentId: failedMessage.id });
    } finally {
      retrying.current = false;
    }
  }

  function generateDrafts(sourceId: string) {
    const thread = runtime.thread.getState();
    if (
      sendDisabled ||
      context.evolution?.compareBranchId ||
      thread.isRunning ||
      thread.messages.at(-1)?.id !== sourceId
    )
      return;
    runtime.thread.append(
      "请把上一条回复中的可执行建议整理成任务草稿。保留明确的优先级、计划日期和截止日期，未明确的日期留空。",
    );
  }

  useEffect(
    () => () => {
      prepareRequest.current?.abort();
      if (runtime.thread.getState().isRunning) runtime.thread.cancelRun();
    },
    [runtime],
  );

  function changeThread(action: ThreadAction) {
    if (runtime.thread.getState().isRunning || preparing) return false;
    const result = session.changeThread(
      action.type === "new" || action.type === "open"
        ? { ...action, keepDraft: Boolean(composer.getState().text.trim()) }
        : action,
    );
    setStorageStatus(result);
    if (result !== "available") return false;
    if (action.type === "delete") {
      const cache = assistantComposerStorage(accountId, action.id);
      cache.write("draft", "");
      cache.write("failed-message", "");
    }
    if (focusedTask && session.threadId !== threadId && session.readSnapshot().topicTaskId !== focusedTask.id) {
      window.history.replaceState(window.history.state, "", ROUTES.assistant);
    }
    refresh();
    return true;
  }

  async function prepareFollowUp(taskId: string, card: EvolutionSummaryCardData, action: EvolutionFollowUpAction) {
    if (runtime.thread.getState().isRunning || prepareRequest.current) return;
    setFollowUpError(undefined);
    const controller = new AbortController();
    prepareRequest.current = controller;
    setPreparing(true);
    try {
      const task = await fetchFocus(accountId, taskId, controller.signal);
      if (controller.signal.aborted) return;
      const { filters, needsScope } = restoreEvolutionFilters(card, task);
      if (action === "compare") {
        if (needsScope || filters.scope?.type !== "branch") {
          setFollowUpError("原分支已不可用，请重新选择分支后再对比。");
          return;
        }
        if (task.branches.length < 2) {
          setFollowUpError("这项任务只有一条可对比的分支。");
          return;
        }
      }
      setContextDialog({
        followUp: true,
        initial: {
          task,
          evolution: {
            filters,
            needsScope,
            timeZone: card.timeZone,
            compareBranchId: action === "compare" ? "" : undefined,
          },
        },
      });
    } catch (error) {
      if (!controller.signal.aborted) setFollowUpError(assistantRequestError(error));
    } finally {
      prepareRequest.current = null;
      setPreparing(false);
    }
  }

  function reviewSharedContext() {
    if (failedMessage?.code === "selection_changed") {
      setContextDialog({ initial: { ...context, backlog: undefined }, chooseBacklog: true });
    } else if (failedMessage?.code === "task_unavailable" || failedMessage?.code === "branch_missing") {
      // Force a fresh task / branch list. Never reuse a missing scope on retry.
      setContextDialog({ initial: { backlog: context.backlog } });
    } else {
      setContextDialog({ initial: context });
    }
  }

  const taskId = session.readSnapshot().topicTaskId;
  const settingsLink = settingsLinkForThread(accountId, threadId, taskId);
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className={styles.thread}>
        <ChatHeader
          {...props}
          preparing={preparing}
          settingsLink={settingsLink}
          onNew={() => changeThread({ type: "new" })}
          onHistory={() => setHistoryOpen(true)}
        />
        <ThreadPrimitive.Viewport
          className={styles.viewport}
          turnAnchor="top"
          scrollToBottomOnInitialize={initialMessages.length > 0}
          data-lenis-prevent
          aria-label="对话消息"
        >
          <div className={styles.transcript}>
            <EvolutionFollowUpContext value={{ prepare: prepareFollowUp, loading: preparing }}>
              <TaskDraftSessionContext value={{ accountId, session, setStorageStatus, generateDrafts }}>
                <FailedMessageContext
                  value={
                    failedMessage
                      ? {
                          ...failedMessage,
                          retry: () => void retryFailedMessage(),
                          onReview: failedMessage.shared ? reviewSharedContext : undefined,
                          lostSelection: failedMessage.shared && !describeContext(context),
                          next: taskId ? buildTaskDiscussionHref(taskId) : ROUTES.assistant,
                          settingsLink,
                        }
                      : undefined
                  }
                >
                  <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage, UserEditComposer }} />
                </FailedMessageContext>
              </TaskDraftSessionContext>
            </EvolutionFollowUpContext>
            {readingEvolution && <EvolutionSummaryPending />}
          </div>
        </ThreadPrimitive.Viewport>
        {preparing && (
          <p className={styles.notice} role="status">
            正在确认任务范围…
          </p>
        )}
        {followUpError && (
          <p className={styles.notice} role="alert">
            {followUpError}
            <button type="button" onClick={() => setFollowUpError(undefined)}>
              关闭
            </button>
          </p>
        )}
        <AssistantComposer
          {...props}
          settingsLink={settingsLink}
          context={context}
          inputRef={composerInput}
          disabled={sendDisabled}
          onPrompt={(text) => {
            composer.setText(text);
            composerStorage.write("draft", text);
          }}
          onContext={() => setContextDialog({ initial: context })}
          onBacklog={() => setContextDialog({ initial: context, chooseBacklog: true })}
          onClear={() => updateContext({})}
        >
          <RecentConversations
            session={session}
            cloudStatus={props.cloudStatus}
            onAction={changeThread}
            onHistory={() => setHistoryOpen(true)}
          />
        </AssistantComposer>
      </ThreadPrimitive.Root>
      {historyOpen && (
        <ConversationHistoryDialog
          session={session}
          cloudStatus={props.cloudStatus}
          onClose={() => setHistoryOpen(false)}
          onAction={changeThread}
        />
      )}
      {contextDialog && (
        <TaskContextDialog
          {...contextDialog}
          accountId={accountId}
          canSend={canSend}
          onClose={() => setContextDialog(undefined)}
          onApply={(value, compare) => {
            setContextDialog(undefined);
            updateContext(value);
            if (compare && !sendDisabled && !runtime.thread.getState().isRunning) {
              runtime.thread.append("请比较这两条分支在所选日期范围内的进展、提交成果和采纳或撤回记录。");
            } else requestAnimationFrame(() => composerInput.current?.focus());
          }}
        />
      )}
    </AssistantRuntimeProvider>
  );
}

function ChatHeader({
  session,
  settingsLink,
  cloudStatus,
  storageStatus,
  onReload,
  onNew,
  onHistory,
  preparing,
}: SessionProps & {
  settingsLink: AssistantSettingsLink;
  onNew: () => void;
  onHistory: () => void;
  preparing: boolean;
}) {
  const busy = useAuiState(({ thread }) => thread.isRunning) || preparing;
  const empty = useAuiState(({ thread }) => thread.isEmpty);
  const draft = useAuiState(({ thread }) => Boolean(thread.composer.text.trim()));
  const snapshot = session.readSnapshot();
  const title = empty ? undefined : threadTitle({ ...snapshot, id: session.threadId });
  return (
    <>
      <AssistantHeading title={title}>
        <button
          type="button"
          className="page-toolbar__control"
          aria-label="历史对话"
          title="历史对话"
          onClick={onHistory}
          disabled={busy}
        >
          <History size={17} />
          <span>历史对话</span>
        </button>
        <button
          type="button"
          className="page-toolbar__control"
          aria-label="新对话"
          title="新对话"
          onClick={onNew}
          disabled={busy || (empty && !draft) || cloudStatus === "conflict"}
        >
          <MessageSquarePlus size={17} />
          <span>新对话</span>
        </button>
        <SettingsButton settingsLink={settingsLink} />
      </AssistantHeading>
      {(cloudStatus === "offline" || cloudStatus === "conflict" || cloudStatus === "full") && (
        <div className={styles.notice} role="status">
          {cloudLabels[cloudStatus]}
          {cloudStatus === "offline" && (
            <button type="button" disabled={busy} onClick={() => onReload(false)}>
              重试同步
            </button>
          )}
          {cloudStatus === "conflict" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm("载入云端版本并舍弃此浏览器里尚未同步的对话和草稿？")) onReload(true);
              }}
            >
              载入云端版本
            </button>
          )}
          {cloudStatus === "full" && (
            <button type="button" disabled={busy} onClick={onHistory}>
              管理对话
            </button>
          )}
        </div>
      )}
      {storageStatus !== "available" && (
        <div role="status" className={styles.notice}>
          {storageStatus === "changed"
            ? "另一个标签页已更新此账号的对话。请先复制本页未保存的内容，再刷新页面。"
            : "浏览器暂时无法保存会话。当前标签页的编辑可能无法在刷新后恢复。"}
        </div>
      )}
    </>
  );
}
