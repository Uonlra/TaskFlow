"use client";

import { ArrowUp, CircleHelp, Link2, LogIn } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useRef, useState } from "react";

import { useAuth } from "@/features/auth/providers/auth-provider";
import { useKeyedQuery } from "@/shared/hooks/use-keyed-query";

import styles from "./assistant-chat.module.css";
import { assistantRequest, assistantRequestError, fetchFocus } from "./assistant-client";
import { AssistantDialog, AssistantFooter, AssistantHeading, AssistantLoading } from "./assistant-elements";
import { AssistantSuggestions, AssistantWelcome, insertPrompt } from "./assistant-start";
import { inputLimit } from "./conversation-window";
import { useKeyStatusChannel } from "./deepseek-key-events";
import { guestLoginHref } from "./guest-draft";

const AssistantChat = dynamic(() => import("./assistant-chat").then((module) => module.AssistantChat), {
  loading: AssistantLoading,
});

type Props = { cloudEnabled: boolean; taskId?: string; invalidTask: boolean; resume?: string };

export function AssistantWorkspace(props: Props) {
  const { user, isLoading } = useAuth();
  return (
    <section aria-label="AI 助手工作区" className={styles.workspace}>
      {isLoading ? (
        <AssistantLoading />
      ) : user ? (
        <AccountWorkspace key={JSON.stringify([user.id, props.taskId])} {...props} accountId={user.id} />
      ) : (
        <GuestWorkspace taskId={props.taskId} />
      )}
    </section>
  );
}

function AccountWorkspace({ accountId, cloudEnabled, taskId, invalidTask, resume }: Props & { accountId: string }) {
  const key = useKeyedQuery({
    key: accountId,
    enabled: true,
    load: useCallback(
      (signal) => assistantRequest<{ configured: boolean }>("deepseek-key", accountId, signal),
      [accountId],
    ),
    formatError: assistantRequestError,
  });
  useKeyStatusChannel(accountId, key.reload);
  const focus = useKeyedQuery({
    key: taskId ?? null,
    enabled: Boolean(taskId),
    load: useCallback((signal) => fetchFocus(accountId, taskId ?? "", signal), [accountId, taskId]),
    formatError: assistantRequestError,
  });
  if (focus.isLoading) return <AssistantLoading />;
  return (
    <>
      {(invalidTask || focus.error) && (
        <div className={styles.notice} role="status">
          暂时无法打开这项任务，仍可继续对话。
          {focus.error && (
            <button type="button" onClick={() => void focus.reload()}>
              重试
            </button>
          )}
        </div>
      )}
      <AssistantChat
        accountId={accountId}
        cloudEnabled={cloudEnabled}
        canSend={key.data?.configured === true && !key.isLoading && !key.error}
        keyLoading={key.isLoading}
        keyError={key.error}
        onRetryKey={key.reload}
        focusedTask={focus.data ?? undefined}
        resume={resume}
      />
    </>
  );
}

function GuestWorkspace({ taskId }: { taskId?: string }) {
  const [message, setMessage] = useState("");
  const [dialog, setDialog] = useState<"guide" | "tasks" | "storage">();
  const input = useRef<HTMLTextAreaElement>(null);
  function login() {
    try {
      window.location.assign(guestLoginHref(taskId, message));
    } catch {
      setDialog("storage");
    }
  }
  return (
    <>
      <AssistantHeading>
        <button className="page-toolbar__control" type="button" onClick={() => setDialog("guide")}>
          <CircleHelp size={16} />
          使用说明
        </button>
      </AssistantHeading>
      <div className={styles.landing} data-lenis-prevent>
        <div className={styles.landingBody}>
          <AssistantWelcome />
          <form
            className={styles.composer}
            onSubmit={(e) => {
              e.preventDefault();
              login();
            }}
          >
            <textarea
              ref={input}
              aria-label="消息"
              placeholder="输入你的想法、任务或计划…"
              rows={2}
              maxLength={inputLimit}
              value={message}
              onChange={(e) => setMessage(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && message.trim()) {
                  e.preventDefault();
                  login();
                }
              }}
            />
            <div className={styles.composerActions}>
              <button type="button" className={styles.tool} onClick={() => setDialog("tasks")}>
                <Link2 size={16} />
                {taskId ? "待关联任务" : "关联任务"}
              </button>
              <button className={styles.primary} type="submit">
                登录后发送
                <ArrowUp size={16} />
              </button>
            </div>
          </form>
          <AssistantSuggestions onChoose={(text) => insertPrompt(input.current, text, setMessage)} />
        </div>
      </div>
      <AssistantFooter />
      {dialog && (
        <AssistantDialog
          title={dialog === "guide" ? "使用 AI 助手" : dialog === "storage" ? "无法暂存输入" : "关联任务"}
          onClose={() => setDialog(undefined)}
        >
          <div className={styles.guide}>
            {dialog === "storage" ? (
              <p role="alert">浏览器未允许暂存内容，请先复制输入的文字。继续登录后需要重新粘贴。</p>
            ) : (
              <>
                {dialog === "guide" && (
                  <p>选一个快捷提问，或直接描述目标。登录后在助手设置中保存自己的 DeepSeek API Key，即可发送消息。</p>
                )}
                <p>
                  在「关联任务」中查看一项任务的演进，或对比两条分支。在「选待办」中勾选需要排期的任务。默认不共享任何任务。
                </p>
                <p>生成的任务草稿可以修改，只有点击「保存任务」才会写入任务列表。</p>
                <small>当前输入会在此标签页暂存 15 分钟，登录后可继续编辑。</small>
              </>
            )}
          </div>
          <div className={styles.dialogActions}>
            <button type="button" className={styles.secondary} onClick={() => setDialog(undefined)}>
              继续编辑
            </button>
            <button
              type="button"
              className={styles.primary}
              onClick={dialog === "storage" ? () => window.location.assign(guestLoginHref(taskId, "")) : login}
            >
              <LogIn size={16} />
              登录并继续
            </button>
          </div>
        </AssistantDialog>
      )}
    </>
  );
}
