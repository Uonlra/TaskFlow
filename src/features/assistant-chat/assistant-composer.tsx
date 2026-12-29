"use client";

import { ComposerPrimitive, ThreadPrimitive, useAuiState } from "@assistant-ui/react";
import { ArrowDownToLine, ArrowUp, ChevronDown, KeyRound, Link2, ListChecks, Square, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import type { ReactNode, RefObject } from "react";

import type { AssistantChatProps } from "./assistant-chat";
import styles from "./assistant-chat.module.css";
import { AssistantFooter } from "./assistant-elements";
import type { AssistantSettingsLink } from "./assistant-navigation";
import { AssistantSuggestions, AssistantWelcome, insertPrompt } from "./assistant-start";
import { inputLimit } from "./conversation-window";
import { describeContext, type TaskContext } from "./task-context-dialog";

const AnimatedComposer = motion.create(ComposerPrimitive.Root);

type Props = AssistantChatProps & {
  settingsLink: AssistantSettingsLink;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  context: TaskContext;
  disabled: boolean;
  onPrompt: (text: string) => void;
  onContext: () => void;
  onBacklog: () => void;
  onClear: () => void;
  children?: ReactNode;
};

export function AssistantComposer({
  canSend,
  keyLoading,
  keyError,
  onRetryKey,
  context,
  inputRef,
  disabled,
  onPrompt,
  onContext,
  onBacklog,
  onClear,
  settingsLink,
  children,
}: Props) {
  const empty = useAuiState(({ thread }) => thread.isEmpty);
  const running = useAuiState(({ thread }) => thread.isRunning);
  const length = useAuiState(({ thread }) => thread.composer.text.length);
  const hasText = useAuiState(({ thread }) => Boolean(thread.composer.text.trim()));
  const reducedMotion = useReducedMotion();
  const shared = describeContext(context);
  const task = context.task;
  const suggestionMode = context.evolution ? "evolution" : context.backlog?.length ? "planning" : "default";
  return (
    <>
      <div className={empty ? styles.landing : styles.dock} data-lenis-prevent>
        <div className={styles.landingBody}>
          {empty && (
            <AssistantWelcome
              taskTitle={task?.title}
              shared={Boolean(context.basic || context.evolution)}
              planningCount={context.backlog?.length}
            />
          )}
          <AnimatedComposer
            className={styles.composer}
            layout={reducedMotion ? false : "position"}
            layoutDependency={empty}
            transition={{ layout: { type: "spring", stiffness: 310, damping: 32, mass: 0.85 } }}
          >
            {(task || shared) && (
              <div className={styles.contextChip} data-active={Boolean(shared)}>
                <button type="button" disabled={running} onClick={onContext}>
                  <Link2 size={14} />
                  <span>{shared ? `将共享 · ${shared}` : `选择共享内容 · ${task?.title}`}</span>
                  <ChevronDown size={14} />
                </button>
                <button type="button" aria-label="取消关联" onClick={onClear} disabled={running}>
                  <X size={14} />
                </button>
              </div>
            )}
            <ComposerPrimitive.Input
              ref={inputRef}
              aria-label="消息"
              placeholder={empty ? "输入你的想法、任务或计划…" : "继续提问…"}
              maxLength={inputLimit}
              rows={empty ? 2 : 1}
              submitMode="enter"
            />
            <div className={styles.composerActions}>
              <button
                type="button"
                className={styles.tool}
                onClick={onContext}
                disabled={running || (disabled && canSend)}
                aria-label="关联任务"
                title="选择要与 DeepSeek 共享的任务摘要"
              >
                <Link2 size={16} />
                {shared ? "调整范围" : "关联任务"}
              </button>
              {empty && !task && !shared && canSend && length <= inputLimit - 500 && (
                <button type="button" className={styles.tool} onClick={onBacklog} disabled={disabled}>
                  <ListChecks size={17} /> 选待办
                </button>
              )}
              {!empty && (
                <ThreadPrimitive.ScrollToBottom
                  type="button"
                  className={`${styles.tool} ${styles.scrollButton}`}
                  aria-label="回到最新消息"
                  title="回到最新消息"
                  behavior={reducedMotion ? "instant" : "smooth"}
                >
                  <ArrowDownToLine size={16} />
                  <span>最新消息</span>
                </ThreadPrimitive.ScrollToBottom>
              )}
              {length > inputLimit - 500 ? (
                <span role="status" className={styles.model}>
                  {length}/{inputLimit}
                </span>
              ) : empty ? (
                <span aria-hidden="true" className={styles.keyboardHint}>
                  Shift + Enter 换行
                </span>
              ) : (
                <span className={styles.model}>DeepSeek</span>
              )}
              {running ? (
                <ComposerPrimitive.Cancel className={styles.send} aria-label="停止生成" title="停止生成">
                  <Square size={14} fill="currentColor" />
                </ComposerPrimitive.Cancel>
              ) : !canSend && !keyLoading ? (
                <Link prefetch={false} className={styles.primary} {...settingsLink}>
                  <KeyRound size={15} />
                  配置密钥
                </Link>
              ) : (
                <ComposerPrimitive.Send
                  className={styles.send}
                  aria-label="发送"
                  title="发送（Enter），换行（Shift + Enter）"
                  disabled={disabled || !hasText}
                >
                  <ArrowUp size={21} strokeWidth={2.3} />
                </ComposerPrimitive.Send>
              )}
            </div>
          </AnimatedComposer>
          {!canSend && (
            <p role="status" className={styles.setup}>
              {keyLoading ? (
                "正在确认密钥状态…"
              ) : keyError ? (
                <>
                  {keyError}
                  <button type="button" className={styles.textButton} onClick={onRetryKey}>
                    重试
                  </button>
                </>
              ) : (
                <>
                  发送消息前，请在
                  <Link prefetch={false} {...settingsLink}>
                    助手设置
                  </Link>
                  中保存个人 DeepSeek API Key。
                </>
              )}
            </p>
          )}
          {empty && (
            <AssistantSuggestions
              key={suggestionMode}
              focused={Boolean(task)}
              mode={suggestionMode}
              onChoose={(text) => insertPrompt(inputRef.current, text, onPrompt)}
            />
          )}
          {empty && !task && !shared && children}
        </div>
      </div>
      <AssistantFooter />
    </>
  );
}
