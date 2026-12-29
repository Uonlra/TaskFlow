"use client";

import {
  ActionBarPrimitive,
  ComposerPrimitive,
  MessagePartPrimitive,
  MessagePrimitive,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import { ArrowDownToLine, ExternalLink, ListPlus, RefreshCw } from "lucide-react";
import { createContext, useContext } from "react";

import { buildTaskEvolutionHref } from "@/features/tasks/utils/task-evolution-navigation";

import styles from "./assistant-chat.module.css";
import { assistantErrors, type AssistantErrorCode } from "./assistant-errors";
import { AssistantMark } from "./assistant-mark";
import { AssistantMessageMarkdown } from "./assistant-message-markdown";
import type { AssistantSettingsLink } from "./assistant-navigation";
import { AssistantRecoveryLink } from "./assistant-recovery-link";
import { BranchComparisonCard } from "./branch-comparison-card";
import { inputLimit } from "./conversation-window";
import { CopyButton } from "./copy-button";
import { EvolutionSummaryCard } from "./evolution-summary-card";
import { taskDraftToolName } from "./task-draft";
import { TaskDraftSessionContext, TaskDraftCards } from "./task-draft-card";
import { taskReferencePattern, type AssistantTaskReference } from "./task-references";

export type FailedMessage = { id: string; code: AssistantErrorCode; shared?: boolean };
export const FailedMessageContext = createContext<
  | (FailedMessage & {
      retry: () => void;
      next: string;
      settingsLink: AssistantSettingsLink;
      onReview?: () => void;
      lostSelection?: boolean;
    })
  | undefined
>(undefined);

export function UserMessage() {
  const failed = useContext(FailedMessageContext);
  const messageId = useAuiState(({ message }) => message.id);
  const sendDisabled = useAuiState(({ thread }) => thread.isSendDisabled || thread.isRunning);
  return (
    <MessagePrimitive.Root className={styles.user}>
      <div className={styles.userBubble}>
        <MessagePrimitive.Parts />
      </div>
      {failed?.id === messageId && (
        <div className={styles.failedMessage}>
          <p role="status">{assistantErrors[failed.code]}</p>
          {failed.lostSelection && <p>本次未关联任务。需要原任务信息时，请重新选择共享范围。</p>}
          <ActionBarPrimitive.Root className={styles.messageActions} hideWhenRunning>
            <AssistantRecoveryLink code={failed.code} next={failed.next} settingsLink={failed.settingsLink} />
            {failed.onReview && (
              <button type="button" className={styles.retry} onClick={failed.onReview}>
                {failed.code === "selection_changed" ? "重新选择待办" : "调整共享范围"}
              </button>
            )}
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

export function UserEditComposer() {
  const sendDisabled = useAuiState(({ thread }) => thread.isSendDisabled || thread.isRunning);
  return (
    <ComposerPrimitive.Root className={styles.editMessage} data-assistant-edit="message">
      <ComposerPrimitive.Input aria-label="编辑失败的消息" maxLength={inputLimit} autoFocus submitMode="ctrlEnter" />
      <div className={styles.messageActions}>
        <ComposerPrimitive.Cancel className={styles.retry}>取消编辑</ComposerPrimitive.Cancel>
        <ComposerPrimitive.Send className={styles.retry} disabled={sendDisabled}>
          发送修改
        </ComposerPrimitive.Send>
      </div>
    </ComposerPrimitive.Root>
  );
}

function CopyReply() {
  const content = useAuiState(({ message }) =>
    message.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n")
      .replace(taskReferencePattern, "")
      .trim(),
  );
  return content ? <CopyButton label="复制回复" getText={() => content} /> : null;
}

function SharedTasks() {
  const references = useAuiState(({ message }) => message.metadata.custom.taskReferences) as
    readonly AssistantTaskReference[] | undefined;
  const tasks = references?.flatMap((ref, index) => (ref.eventId ? [] : [{ ...ref, number: index + 1 }]));
  if (!tasks || tasks.length < 2) return null;
  return (
    <details className={styles.sharedTasks}>
      <summary>本轮关联了 {tasks.length} 项任务</summary>
      <div data-lenis-prevent>
        {tasks.map(({ id, title, number }) => (
          <a key={number} href={buildTaskEvolutionHref(id)} target="_blank" rel="noopener noreferrer" title={title}>
            <span>{number}</span>
            <strong>{title}</strong>
            <ExternalLink size={13} aria-hidden />
          </a>
        ))}
      </div>
    </details>
  );
}

export function AssistantMessage() {
  const aui = useAui();
  const truncated = useAuiState(({ message }) => message.metadata.custom.truncated === true);
  const hasText = useAuiState(({ message }) =>
    message.content.some((item) => item.type === "text" && item.text.trim()),
  );
  const generateDrafts = useContext(TaskDraftSessionContext)?.generateDrafts;
  const sendDisabled = useAuiState(({ thread }) => thread.isSendDisabled);
  const isError = useAuiState(
    ({ message }) => message.status?.type === "incomplete" && message.status.reason === "error",
  );
  const isInterrupted = useAuiState(
    ({ message }) => message.status?.type === "incomplete" && message.status.reason === "cancelled",
  );
  const messageId = useAuiState(({ message }) => message.id);
  const last = useAuiState(({ message }) => message.isLast);
  const comparison = useAuiState(({ message }) => Boolean(message.metadata.custom.branchComparison));
  const running = useAuiState(({ message }) => message.status?.type === "running");
  const waiting = running && !hasText;
  const hasDrafts = useAuiState(({ message }) =>
    message.content.some((part) => part.type === "tool-call" && part.toolName === taskDraftToolName),
  );
  const complete = useAuiState(({ message }) => message.status?.type === "complete");
  const canGenerateDrafts = last && complete && hasText && !truncated;
  if (!running && !hasText && !hasDrafts && !isInterrupted) return null;

  return (
    <MessagePrimitive.Root className={styles.reply}>
      <div className={styles.replyHeading}>
        <AssistantMark size={20} />
        AI 助手
      </div>
      <EvolutionSummaryCard />
      <BranchComparisonCard />
      <MessagePrimitive.Parts
        components={{ Text: AssistantMessageText, tools: { by_name: { [taskDraftToolName]: TaskDraftCards } } }}
      />
      {waiting && (
        <div className={styles.thinking} role="status">
          {hasDrafts ? "正在整理任务草稿" : "正在思考"}
          <i />
          <i />
          <i />
        </div>
      )}
      {complete && hasText && <SharedTasks />}
      {truncated && (
        <p className={styles.stopped} role="status">
          本轮回复已达到长度上限。
        </p>
      )}
      {isInterrupted && (
        <p className={styles.stopped} role="status">
          已停止生成
        </p>
      )}
      {!isError && (
        <ActionBarPrimitive.Root className={styles.messageActions} hideWhenRunning>
          <CopyReply />
          {last && (truncated || isInterrupted) && hasText && !hasDrafts && !comparison && (
            <button
              type="button"
              className={styles.retry}
              disabled={sendDisabled}
              onClick={() => aui.thread().append("请从上次中断的位置继续回答，保留原有结构，不重复已经给出的内容。")}
            >
              <ArrowDownToLine size={15} /> 继续生成
            </button>
          )}
          {last && !hasDrafts && !comparison && (
            <ActionBarPrimitive.Reload
              className={styles.retry}
              disabled={sendDisabled}
              aria-label="重新生成"
              title="重新生成"
            >
              <RefreshCw size={14} />
            </ActionBarPrimitive.Reload>
          )}
          {generateDrafts && canGenerateDrafts && !hasDrafts && (
            <button
              type="button"
              className={`${styles.retry} ${styles.createDraft}`}
              disabled={sendDisabled}
              onClick={() => generateDrafts(messageId)}
            >
              <ListPlus size={16} />
              生成任务草稿
            </button>
          )}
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
        <span className={styles.streaming} aria-hidden="true"></span>
      </MessagePartPrimitive.InProgress>
    </>
  );
}
