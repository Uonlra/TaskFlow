"use client";

import { AssistantChatTransport, useChatRuntime } from "@assistant-ui/ai-sdk";
import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  AuiIf,
  ComposerPrimitive,
  MessagePartPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
} from "@assistant-ui/react";
import Link from "next/link";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";

import { useAuth } from "@/features/auth/providers/auth-provider";
import type { Task } from "@/features/tasks/types/task.types";
import { requestJson } from "@/shared/lib/api/client";
import { ROUTES } from "@/shared/lib/constants/routes";

import styles from "./assistant-chat.module.css";
import {
  assistantErrorPayload,
  assistantErrors,
  parseAssistantRuntimeError,
  readAssistantErrorCode,
  type AssistantErrorCode,
} from "./assistant-errors";
import { AssistantMessageMarkdown } from "./assistant-message-markdown";
import { buildAssistantSettingsHref } from "./assistant-navigation";
import { AssistantRecoveryLink } from "./assistant-recovery-link";
import { createAssistantSession, type AssistantSession, type CloudSyncStatus } from "./assistant-session";
import {
  formatEvolutionRange,
  restoreEvolutionFilters,
  type EvolutionSummaryCardData,
} from "./evolution-summary-card-data";
import { BranchComparisonCard } from "./branch-comparison-card";
import { assistantComposerStorage } from "./composer-storage";
import {
  EvolutionFollowUpContext,
  EvolutionSummaryCard,
  EvolutionSummaryPending,
  type EvolutionFollowUpAction,
} from "./evolution-summary-card";
import type { LocalSessionStatus } from "./local-session";
import { taskDraftToolName } from "./task-draft";
import { TaskDraftSessionContext, TaskDraftCards } from "./task-draft-card";
import { isEvolutionDateRangeOrdered, type TaskEvolutionFilters } from "./task-evolution-filters";
import { buildTaskDiscussionHref, toFocusedAssistantTask, type FocusedAssistantTask } from "./task-focus";
import type { AssistantTaskReference } from "./task-references";

type AssistantChatProps = {
  accountId: string;
  cloudEnabled: boolean;
  canSend: boolean;
  focusedTask?: FocusedAssistantTask;
};

type EvolutionQuery = {
  filters: TaskEvolutionFilters;
  shared: boolean;
  prepared?: boolean;
  needsScope?: boolean;
  timeZone?: string;
  compareBranchId?: string;
};

export function AssistantChat({ accountId, cloudEnabled, canSend, focusedTask }: AssistantChatProps) {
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
      canSend={canSend}
      focusedTask={focusedTask}
      preferCloud={load.preferCloud}
      onReload={(preferCloud) => setLoad(({ revision }) => ({ revision: revision + 1, preferCloud }))}
    />
  );
}

function AssistantChatLoader({
  accountId,
  cloudEnabled,
  canSend,
  focusedTask,
  preferCloud,
  onReload,
}: AssistantChatProps & {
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
  return (
    <AssistantChatSession
      accountId={accountId}
      canSend={canSend}
      focusedTask={focusedTask}
      session={session}
      cloudStatus={cloudStatus}
      onReload={onReload}
    />
  );
}

const cloudLabels: Record<CloudSyncStatus, string> = {
  local: "对话和草稿保存在此浏览器",
  syncing: "正在同步对话和草稿…",
  synced: "对话和草稿已同步到此账号",
  offline: "云端暂时不可用，当前改动保存在此浏览器",
  conflict: "云端已有更新。本机改动已保留，暂停同步。",
};

type FailedMessage = { id: string; code: AssistantErrorCode };

const FailedMessageContext = createContext<
  (FailedMessage & { retry: () => void; next: string; keySettingsHref: string }) | undefined
>(undefined);

function AssistantChatSession({
  accountId,
  canSend,
  focusedTask,
  session,
  cloudStatus,
  onReload,
}: {
  accountId: string;
  canSend: boolean;
  focusedTask?: FocusedAssistantTask;
  session: AssistantSession;
  cloudStatus: CloudSyncStatus;
  onReload: (preferCloud: boolean) => void;
}) {
  const [storageStatus, setStorageStatus] = useState<LocalSessionStatus>(session.initialStatus);
  const [initialMessages] = useState(() => session.initialMessages);
  const [composerStorage] = useState(() => assistantComposerStorage(accountId));
  const [failedMessage, setFailedMessage] = useState<FailedMessage | undefined>(() => {
    const id = initialMessages.findLast(({ role }) => role === "user")?.id;
    if (!id) return;
    const stored = composerStorage.read("failed-message");
    if (stored === id) return { id, code: "message_failed" };
    try {
      const value = JSON.parse(stored);
      const code = readAssistantErrorCode(value?.code);
      if (value?.id === id && code) return { id, code };
    } catch {
      // Old or unavailable storage can leave no recovery marker.
    }
  });
  const requestError = useRef<AssistantErrorCode | undefined>(undefined);
  const retrying = useRef(false);
  const evolutionFilterId = useId();
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const scopeInput = useRef<HTMLSelectElement>(null);
  const comparisonInput = useRef<HTMLSelectElement>(null);
  const requestedFocus = useRef<EvolutionFollowUpAction | null>(null);
  const [activeTask, setActiveTask] = useState(focusedTask);
  const [includeFocusedTask, setIncludeFocusedTask] = useState(false);
  const [includeTaskList, setIncludeTaskList] = useState(false);
  const [evolutionQuery, setEvolutionQuery] = useState<EvolutionQuery>();
  const [readingEvolution, setReadingEvolution] = useState(false);
  const [preparingFollowUp, setPreparingFollowUp] = useState(false);
  const [followUpError, setFollowUpError] = useState<string>();
  const invalidEvolutionDates = evolutionQuery !== undefined && !isEvolutionDateRangeOrdered(evolutionQuery.filters);
  const awaitingConsent = evolutionQuery?.prepared && !evolutionQuery.shared;
  const comparing = evolutionQuery?.compareBranchId !== undefined;
  const baseBranchId =
    evolutionQuery?.filters.scope?.type === "branch" ? evolutionQuery.filters.scope.branchId : undefined;
  const baseIndex = activeTask?.branches.findIndex(({ id }) => id === baseBranchId) ?? -1;
  const sendDisabled = !canSend || Boolean(awaitingConsent || preparingFollowUp || invalidEvolutionDates);

  const [{ transport, updateRequestContext, isPreparingFollowUp }] = useState(() => {
    const requestContext = {
      taskId: focusedTask?.id,
      includeTasks: false,
      includeFocusedTask: false,
      query: undefined as EvolutionQuery | undefined,
      preparingFollowUp: false,
    };
    return {
      transport: new AssistantChatTransport({
        api: "/api/assistant-chat",
        body: () => {
          const { taskId, includeTasks, includeFocusedTask, query } = requestContext;
          return {
            accountId,
            includeTasks: query?.compareBranchId ? false : includeTasks,
            focusedTaskId: includeFocusedTask && !query?.compareBranchId ? taskId : undefined,
            focusedEvolutionTaskId: query?.shared ? taskId : undefined,
            evolutionFilters: query?.shared ? query.filters : undefined,
            compareBranchId: query?.shared ? query.compareBranchId : undefined,
            timeZone: (query?.shared && query.timeZone) || Intl.DateTimeFormat().resolvedOptions().timeZone,
          };
        },
        prepareSendMessagesRequest: ({ body, id, messages, trigger, messageId, requestMetadata }) => {
          const { query, preparingFollowUp } = requestContext;
          if (preparingFollowUp || (query?.prepared && !query.shared)) {
            throw new Error(JSON.stringify(assistantErrorPayload("scope_required")));
          }
          if (query && !isEvolutionDateRangeOrdered(query.filters)) {
            throw new Error(JSON.stringify(assistantErrorPayload("invalid_dates")));
          }
          if (query?.prepared) {
            requestContext.query = { ...query, prepared: false };
            setEvolutionQuery(requestContext.query);
          }
          setReadingEvolution(Boolean(body?.focusedEvolutionTaskId));
          setStorageStatus(session.saveMessages(messages));
          return { body: { ...body, id, messages, trigger, messageId, metadata: requestMetadata } };
        },
      }),
      updateRequestContext(changes: Partial<typeof requestContext>) {
        Object.assign(requestContext, changes);
      },
      isPreparingFollowUp: () => requestContext.preparingFollowUp,
    };
  });

  function updateEvolutionQuery(query: EvolutionQuery | undefined) {
    updateRequestContext({ query });
    setEvolutionQuery(query);
  }
  const runtime = useChatRuntime({
    transport,
    messages: initialMessages,
    isSendDisabled: sendDisabled,
    onError: (error) => {
      requestError.current = parseAssistantRuntimeError(error);
    },
    onFinish: ({ messages, isAbort, isError, isDisconnect }) => {
      setReadingEvolution(false);
      setStorageStatus(session.saveMessages(messages));
      const id = !isAbort && isError ? messages.findLast(({ role }) => role === "user")?.id : undefined;
      const code = requestError.current ?? (isDisconnect ? "connection_interrupted" : "message_failed");
      const failure = id ? { id, code } : undefined;
      requestError.current = undefined;
      setFailedMessage(failure);
      composerStorage.write("failed-message", failure ? JSON.stringify(failure) : "");
    },
  });

  const composer = runtime.thread.composer;
  useEffect(() => {
    const saved = composerStorage.read("draft");
    if (saved) composer.setText(saved);
    return composer.unstable_on("textChange", ({ text, origin }) => {
      // The runtime resets its composer when the user leaves the conversation.
      if (origin === "reset" || origin === "external") return;
      if (!composerStorage.write("draft", text)) setStorageStatus("unavailable");
    });
  }, [composer, composerStorage]);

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
    if (sendDisabled || comparing || thread.isRunning || thread.messages.at(-1)?.id !== sourceId) return;
    runtime.thread.append(
      "请把上一条回复中的可执行建议整理成任务草稿。保留明确的优先级和截止日期，未明确的截止日期留空。",
    );
  }

  useEffect(() => {
    if (!requestedFocus.current) return;
    const input =
      requestedFocus.current === "compare"
        ? comparisonInput.current
        : requestedFocus.current === "editScope"
          ? scopeInput.current
          : composerInput.current;
    requestedFocus.current = null;
    input?.focus();
  }, [evolutionQuery]);

  async function prepareEvolutionFollowUp(
    taskId: string,
    card: EvolutionSummaryCardData,
    action: EvolutionFollowUpAction,
  ) {
    if (runtime.thread.getState().isRunning || isPreparingFollowUp()) return;
    setFollowUpError(undefined);
    let task = activeTask;
    if (!task || task.id !== taskId) {
      updateRequestContext({ preparingFollowUp: true });
      setPreparingFollowUp(true);
      try {
        const result = await requestJson<{ task: Task }>(`/api/tasks/${encodeURIComponent(taskId)}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        });
        if (result.task.id !== taskId) throw new Error("任务标识不符。");
        task = toFocusedAssistantTask(result.task);
      } catch {
        setFollowUpError("暂时无法打开这张卡片对应的任务。请检查任务是否仍可访问后重试。");
        return;
      } finally {
        updateRequestContext({ preparingFollowUp: false });
        setPreparingFollowUp(false);
      }
    }

    const { filters, needsScope } = restoreEvolutionFilters(card, task);
    if (action === "compare") {
      if (needsScope || filters.scope?.type !== "branch") {
        setFollowUpError("无法确认卡片对应的分支。请重新查询该分支后再对比。");
        return;
      }
      if (task.branches.length < 2) {
        setFollowUpError("这项任务只有一条可对比的分支。");
        return;
      }
    }
    if (task.id !== activeTask?.id) {
      updateRequestContext({ taskId: task.id, includeFocusedTask: false });
      setIncludeFocusedTask(false);
      setActiveTask(task);
    }
    requestedFocus.current = needsScope ? "editScope" : action;
    updateEvolutionQuery({
      filters,
      needsScope,
      timeZone: card.timeZone,
      shared: false,
      prepared: true,
      compareBranchId: action === "compare" ? "" : undefined,
    });
  }

  async function clearSession() {
    const location = cloudStatus === "local" ? "此浏览器" : "此账号";
    if (!window.confirm(`清空${location}的对话和草稿？已保存的任务会保留。`)) return;
    const status = await session.clear();
    if (status === "available") {
      composerStorage.write("draft", "");
      composerStorage.write("failed-message", "");
      onReload(false);
    } else setStorageStatus(status);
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
      {activeTask && (
        <section className={styles.focusedTask} aria-label="当前讨论任务">
          <div className={styles.focusedTaskHeader}>
            <div>
              <h2>当前讨论任务</h2>
              <strong>{activeTask.title}</strong>
            </div>
            <Link href={`${ROUTES.tasks}/${encodeURIComponent(activeTask.id)}`} prefetch={false}>
              返回任务详情
            </Link>
          </div>
          {!comparing && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={includeFocusedTask}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    updateRequestContext({ includeFocusedTask: checked });
                    setIncludeFocusedTask(checked);
                  }}
                />
                将当前任务的标题、描述摘要、状态、优先级和日期发给 DeepSeek
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={evolutionQuery?.shared ?? false}
                  disabled={evolutionQuery?.needsScope || preparingFollowUp}
                  onChange={(event) => {
                    const shared = event.currentTarget.checked;
                    updateEvolutionQuery(
                      shared || evolutionQuery?.prepared ? { filters: {}, ...evolutionQuery, shared } : undefined,
                    );
                  }}
                />
                将当前任务的演进摘要发给 DeepSeek
              </label>
            </>
          )}
          {!comparing && evolutionQuery && (
            <>
              <div className={styles.evolutionFilters} role="group" aria-label="演进筛选范围">
                <div>
                  <label htmlFor={`${evolutionFilterId}-scope`}>演进范围</label>
                  <select
                    id={`${evolutionFilterId}-scope`}
                    ref={scopeInput}
                    value={
                      evolutionQuery.needsScope
                        ? "unavailable"
                        : evolutionQuery.filters.scope?.type === "branch"
                          ? `branch:${evolutionQuery.filters.scope.branchId}`
                          : (evolutionQuery.filters.scope?.type ?? "")
                    }
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      const scope = value.startsWith("branch:")
                        ? { type: "branch" as const, branchId: value.slice("branch:".length) }
                        : value === "mainline"
                          ? { type: "mainline" as const }
                          : undefined;
                      updateEvolutionQuery({
                        ...evolutionQuery,
                        needsScope: false,
                        filters: { ...evolutionQuery.filters, scope },
                      });
                    }}
                  >
                    {evolutionQuery.needsScope && (
                      <option value="unavailable" disabled>
                        请选择范围
                      </option>
                    )}
                    <option value="">主线和所有分支</option>
                    <option value="mainline">仅主线</option>
                    {activeTask.branches.map(({ id, title }, index) => (
                      <option key={id} value={`branch:${id}`}>{`分支 ${index + 1} · ${title}`}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`${evolutionFilterId}-from`}>开始日期</label>
                  <input
                    id={`${evolutionFilterId}-from`}
                    type="date"
                    value={evolutionQuery.filters.fromDate ?? ""}
                    max={evolutionQuery.filters.throughDate}
                    onChange={(event) =>
                      updateEvolutionQuery({
                        ...evolutionQuery,
                        filters: { ...evolutionQuery.filters, fromDate: event.currentTarget.value || undefined },
                      })
                    }
                  />
                </div>
                <div>
                  <label htmlFor={`${evolutionFilterId}-through`}>结束日期</label>
                  <input
                    id={`${evolutionFilterId}-through`}
                    type="date"
                    value={evolutionQuery.filters.throughDate ?? ""}
                    min={evolutionQuery.filters.fromDate}
                    onChange={(event) =>
                      updateEvolutionQuery({
                        ...evolutionQuery,
                        filters: { ...evolutionQuery.filters, throughDate: event.currentTarget.value || undefined },
                      })
                    }
                  />
                </div>
              </div>
              {evolutionQuery.timeZone && <p className={styles.evolutionTimeZone}>时区 {evolutionQuery.timeZone}</p>}
              {evolutionQuery.needsScope && (
                <p role="alert" className={styles.error}>
                  这张卡片的分支已无法确认，请重新选择演进范围。
                </p>
              )}
              {invalidEvolutionDates && (
                <p role="alert" className={styles.error}>
                  开始日期不能晚于结束日期。
                </p>
              )}
            </>
          )}
        </section>
      )}
      <ThreadPrimitive.Root className={styles.thread}>
        <ThreadPrimitive.Viewport className={styles.viewport} data-lenis-prevent>
          <AuiIf condition={(state) => state.thread.isEmpty}>
            <div className={styles.empty}>
              <h2>想从哪件事开始？</h2>
              <p>可以安排待办的优先级，也可以把计划拆成可编辑的任务草稿。</p>
            </div>
          </AuiIf>
          <EvolutionFollowUpContext value={{ prepare: prepareEvolutionFollowUp, loading: preparingFollowUp }}>
            <TaskDraftSessionContext
              value={{ accountId, session, setStorageStatus, generateDrafts: comparing ? undefined : generateDrafts }}
            >
              <FailedMessageContext
                value={
                  failedMessage
                    ? {
                        ...failedMessage,
                        retry: () => void retryFailedMessage(),
                        next: focusedTask ? buildTaskDiscussionHref(focusedTask.id) : ROUTES.assistant,
                        keySettingsHref: buildAssistantSettingsHref(focusedTask?.id),
                      }
                    : undefined
                }
              >
                <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage, UserEditComposer }} />
              </FailedMessageContext>
            </TaskDraftSessionContext>
          </EvolutionFollowUpContext>
          {readingEvolution && <EvolutionSummaryPending />}
        </ThreadPrimitive.Viewport>
        {!comparing && (
          <label className={styles.taskContext}>
            <input
              type="checkbox"
              checked={includeTaskList}
              onChange={(event) => {
                setIncludeTaskList(event.currentTarget.checked);
                updateRequestContext({ includeTasks: event.currentTarget.checked });
              }}
            />
            将待办任务摘要发给 DeepSeek，用于安排优先级和日程
          </label>
        )}
        {(preparingFollowUp || followUpError || evolutionQuery?.prepared || comparing) && (
          <div className={styles.followUpStatus}>
            {preparingFollowUp && <p role="status">正在打开卡片对应的任务…</p>}
            {followUpError && <p role="alert">{followUpError}</p>}
            {comparing && evolutionQuery && activeTask && (
              <>
                <div className={styles.comparisonSetup}>
                  <p>
                    基准分支 · 分支 {baseIndex + 1} · {activeTask.branches[baseIndex]?.title}
                  </p>
                  <p className={styles.evolutionTimeZone}>
                    {formatEvolutionRange(evolutionQuery.filters)} · {evolutionQuery.timeZone}
                  </p>
                  <label htmlFor={`${evolutionFilterId}-compare`}>对比分支</label>
                  <select
                    id={`${evolutionFilterId}-compare`}
                    ref={comparisonInput}
                    value={evolutionQuery.compareBranchId}
                    disabled={readingEvolution || preparingFollowUp}
                    onChange={(event) =>
                      updateEvolutionQuery({
                        ...evolutionQuery,
                        compareBranchId: event.currentTarget.value,
                        shared: false,
                        prepared: true,
                      })
                    }
                  >
                    <option value="">请选择另一条分支</option>
                    {activeTask.branches.map(
                      ({ id, title }, index) =>
                        id !== baseBranchId && <option key={id} value={id}>{`分支 ${index + 1} · ${title}`}</option>,
                    )}
                  </select>
                </div>
                <p role="status">
                  {evolutionQuery.shared
                    ? "当前查询范围为这两条分支。"
                    : "选好另一条分支后，可将两侧范围内的记录共享给 DeepSeek 生成对比。"}
                </p>
                {!evolutionQuery.shared && (
                  <button
                    type="button"
                    disabled={!canSend || !evolutionQuery.compareBranchId || preparingFollowUp || readingEvolution}
                    onClick={() => {
                      if (runtime.thread.getState().isRunning) return;
                      updateEvolutionQuery({ ...evolutionQuery, shared: true });
                      runtime.thread.append("请比较这两条分支在所选日期范围内的进展、提交成果和采纳或撤回记录。");
                    }}
                  >
                    确认共享并生成对比
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    requestedFocus.current = "followUp";
                    updateEvolutionQuery(undefined);
                  }}
                >
                  {evolutionQuery.shared ? "结束对比" : "取消对比"}
                </button>
              </>
            )}
            {!comparing && evolutionQuery?.prepared && (
              <>
                <p role="status">
                  {evolutionQuery.shared
                    ? "已确认共享演进摘要。发送时会使用当前查询范围。"
                    : evolutionQuery.needsScope
                      ? "请重新选择演进范围，再确认共享。"
                      : "已载入查询范围。确认将该范围内的演进摘要发给 DeepSeek 后即可发送。"}
                </p>
                {!evolutionQuery.shared && (
                  <button
                    type="button"
                    disabled={preparingFollowUp || evolutionQuery.needsScope || invalidEvolutionDates}
                    onClick={() => {
                      updateEvolutionQuery({ ...evolutionQuery, shared: true });
                      composerInput.current?.focus();
                    }}
                  >
                    确认共享演进摘要
                  </button>
                )}
                <button
                  type="button"
                  disabled={preparingFollowUp}
                  onClick={() => {
                    setFollowUpError(undefined);
                    requestedFocus.current = "followUp";
                    updateEvolutionQuery(undefined);
                  }}
                >
                  取消追问
                </button>
              </>
            )}
          </div>
        )}
        <ComposerPrimitive.Root className={styles.composer}>
          <ComposerPrimitive.Input ref={composerInput} aria-label="消息" placeholder="输入消息…" maxLength={8000} />
          <AuiIf condition={(state) => state.thread.isRunning}>
            <ComposerPrimitive.Cancel>停止</ComposerPrimitive.Cancel>
          </AuiIf>
          <AuiIf condition={(state) => !state.thread.isRunning}>
            <ComposerPrimitive.Send disabled={sendDisabled}>发送</ComposerPrimitive.Send>
          </AuiIf>
        </ComposerPrimitive.Root>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

function UserMessage() {
  const failed = useContext(FailedMessageContext);
  const messageId = useAuiState(({ message }) => message.id);
  const sendDisabled = useAuiState(({ thread }) => thread.isSendDisabled || thread.isRunning);
  return (
    <MessagePrimitive.Root className={styles.user}>
      <MessagePrimitive.Parts />
      {failed?.id === messageId && (
        <div className={styles.failedMessage}>
          <p role="status">{assistantErrors[failed.code]}</p>
          <ActionBarPrimitive.Root className={styles.messageActions} hideWhenRunning>
            <AssistantRecoveryLink code={failed.code} next={failed.next} keySettingsHref={failed.keySettingsHref} />
            <ActionBarPrimitive.Edit className={styles.retry}>编辑消息</ActionBarPrimitive.Edit>
            <button type="button" className={styles.retry} onClick={failed.retry} disabled={sendDisabled}>
              重试发送
            </button>
          </ActionBarPrimitive.Root>
        </div>
      )}
    </MessagePrimitive.Root>
  );
}

function UserEditComposer() {
  const sendDisabled = useAuiState(({ thread }) => thread.isSendDisabled || thread.isRunning);
  return (
    <ComposerPrimitive.Root className={styles.editMessage}>
      <ComposerPrimitive.Input aria-label="编辑失败的消息" maxLength={8000} autoFocus submitMode="ctrlEnter" />
      <div className={styles.messageActions}>
        <ComposerPrimitive.Cancel className={styles.retry}>取消编辑</ComposerPrimitive.Cancel>
        <ComposerPrimitive.Send className={styles.retry} disabled={sendDisabled}>
          发送修改
        </ComposerPrimitive.Send>
      </div>
    </ComposerPrimitive.Root>
  );
}

function AssistantMessage() {
  const generateDrafts = useContext(TaskDraftSessionContext)?.generateDrafts;
  const sendDisabled = useAuiState(({ thread }) => thread.isSendDisabled);
  const isError = useAuiState(
    ({ message }) => message.status?.type === "incomplete" && message.status.reason === "error",
  );
  const messageId = useAuiState(({ message }) => message.id);
  const canGenerateDrafts = useAuiState(
    ({ message }) =>
      message.isLast &&
      message.status?.type === "complete" &&
      message.content.some((part) => part.type === "text" && part.text.trim()) &&
      !message.content.some((part) => part.type === "tool-call" && part.toolName === taskDraftToolName),
  );
  return (
    <MessagePrimitive.Root className={styles.reply}>
      <EvolutionSummaryCard />
      <BranchComparisonCard />
      <MessagePrimitive.Parts
        components={{ Text: AssistantMessageText, tools: { by_name: { [taskDraftToolName]: TaskDraftCards } } }}
      />
      {!isError && (
        <ActionBarPrimitive.Root className={styles.messageActions} hideWhenRunning>
          {generateDrafts && canGenerateDrafts && (
            <button
              type="button"
              className={styles.retry}
              disabled={sendDisabled}
              onClick={() => generateDrafts(messageId)}
            >
              生成任务草稿
            </button>
          )}
          <ActionBarPrimitive.Reload className={styles.retry} disabled={sendDisabled}>
            重新生成
          </ActionBarPrimitive.Reload>
        </ActionBarPrimitive.Root>
      )}
    </MessagePrimitive.Root>
  );
}

function AssistantMessageText() {
  const text = useAuiState(({ part }) => (part.type === "text" ? part.text : ""));
  const references = useAuiState(({ message }) => message.metadata.custom.taskReferences) as
    readonly AssistantTaskReference[] | undefined;

  return (
    <>
      <AssistantMessageMarkdown text={text} references={references} />
      <MessagePartPrimitive.InProgress>
        <span className={styles.streaming} aria-hidden="true">
          ●
        </span>
      </MessagePartPrimitive.InProgress>
    </>
  );
}
