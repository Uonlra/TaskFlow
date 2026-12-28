"use client";

import {
  ActionBarPrimitive,
  ComposerPrimitive,
  MessagePartPrimitive,
  MessagePrimitive,
  useAuiState,
} from "@assistant-ui/react";
import { Check, Copy, ListPlus, RefreshCw } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";

import styles from "./assistant-chat.module.css";
import { assistantErrors, type AssistantErrorCode } from "./assistant-errors";
import { AssistantMark } from "./assistant-mark";
import { AssistantMessageMarkdown } from "./assistant-message-markdown";
import { AssistantRecoveryLink } from "./assistant-recovery-link";
import { BranchComparisonCard } from "./branch-comparison-card";
import { inputLimit } from "./conversation-window";
import { EvolutionSummaryCard } from "./evolution-summary-card";
import { taskDraftToolName } from "./task-draft";
import { TaskDraftSessionContext, TaskDraftCards } from "./task-draft-card";
import { taskReferencePattern, type AssistantTaskReference } from "./task-references";

export type FailedMessage = { id: string; code: AssistantErrorCode };
export const FailedMessageContext = createContext<
  (FailedMessage & { retry: () => void; next: string; keySettingsHref: string }) | undefined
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
  const [state, setState] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!state) return;
    const id = setTimeout(() => setState(undefined), 2200);
    return () => clearTimeout(id);
  }, [state]);
  if (!content) return null;
  return (
    <button
      type="button"
      className={styles.retry}
      title="复制回复"
      aria-label="复制回复"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(content);
          setState("copied");
        } catch {
          setState("failed");
        }
      }}
    >
      {state === "copied" ? <Check size={15} /> : <Copy size={15} />}
      {state && <span role="status">{state === "copied" ? "已复制" : "请手动复制"}</span>}
    </button>
  );
}

export function AssistantMessage() {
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
  const waiting = useAuiState(
    ({ message }) =>
      message.status?.type === "running" && !message.content.some((item) => item.type === "text" && item.text.trim()),
  );
  const hasDrafts = useAuiState(({ message }) =>
    message.content.some((part) => part.type === "tool-call" && part.toolName === taskDraftToolName),
  );
  const canGenerateDrafts = useAuiState(
    ({ message }) =>
      message.isLast &&
      message.status?.type === "complete" &&
      message.content.some((part) => part.type === "text" && part.text.trim()),
  );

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
      {isInterrupted && (
        <p className={styles.stopped} role="status">
          已停止生成
        </p>
      )}
      {!isError && (
        <ActionBarPrimitive.Root className={styles.messageActions} hideWhenRunning>
          <CopyReply />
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
