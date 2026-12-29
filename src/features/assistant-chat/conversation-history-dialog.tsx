"use client";

import {
  Check,
  ChevronRight,
  Cloud,
  FilePenLine,
  HardDrive,
  MessageSquareText,
  Pencil,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useDeferredValue, useState } from "react";

import styles from "./assistant-chat.module.css";
import start from "./assistant-start.module.css";
import { AssistantDialog } from "./assistant-elements";
import type { AssistantSession, CloudSyncStatus } from "./assistant-session";
import { findThreads, threadTitle, type ThreadAction } from "./conversation-history";
import { sessionByteLimit } from "./session-snapshot";

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export const cloudLabels: Record<CloudSyncStatus, string> = {
  local: "对话和草稿保存在此浏览器",
  syncing: "正在同步对话和草稿…",
  synced: "对话和草稿已同步到此账号",
  offline: "暂时无法同步，改动已保留在本机",
  conflict: "其他设备已有更新，已暂停同步。本机改动仍保留。",
  full: "对话记录超出同步容量，请在历史对话中删除不再需要的记录。",
};

type Props = {
  session: AssistantSession;
  cloudStatus: CloudSyncStatus;
  onAction: (action: ThreadAction) => boolean;
  onClose: () => void;
};

export function RecentConversations({
  session,
  cloudStatus,
  onAction,
  onHistory,
}: Omit<Props, "onClose"> & { onHistory: () => void }) {
  const recent = findThreads(session.readSnapshot(), "")
    .filter(({ id }) => id !== session.threadId)
    .slice(0, 2);
  if (!recent.length) return null;
  return (
    <section className={start.recent} aria-label="最近对话" data-recent-conversations>
      <div className={start.sectionTitle}>
        <h3>最近对话</h3>
        <button className={start.seeAll} type="button" onClick={onHistory}>
          查看全部 <ChevronRight size={15} aria-hidden />
        </button>
      </div>
      {recent.map((thread) => {
        const title = threadTitle(thread);
        const Icon = thread.messages.length ? MessageSquareText : FilePenLine;
        return (
          <button
            type="button"
            className={start.recentItem}
            key={thread.id}
            disabled={cloudStatus === "conflict"}
            onClick={() => onAction({ type: "open", id: thread.id })}
          >
            <Icon size={16} aria-hidden />
            <span className={start.resumeLabel}>上次对话</span>
            <span title={title}>{title}</span>
            <ChevronRight className={start.resumeArrow} size={15} aria-hidden />
            {thread.updatedAt && (
              <time dateTime={thread.updatedAt}>{dateFormat.format(new Date(thread.updatedAt))}</time>
            )}
          </button>
        );
      })}
    </section>
  );
}

export function ConversationHistoryDialog({ session, cloudStatus, onAction, onClose }: Props) {
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<{ type: "rename" | "delete"; id: string }>();
  const [error, setError] = useState(false);
  const snapshot = session.readSnapshot();
  const query = useDeferredValue(search);
  const threads = findThreads(snapshot, query);
  const usage = Math.ceil((session.snapshotBytes / sessionByteLimit) * 100);
  const readonly = cloudStatus === "conflict";

  function run(action: ThreadAction) {
    if (!onAction(action)) {
      setError(true);
      return;
    }
    setEdit(undefined);
    setError(false);
    if (action.type === "open" || (action.type === "delete" && action.id === session.threadId)) onClose();
  }

  return (
    <AssistantDialog title="历史对话" onClose={onClose}>
      <label className={styles.search}>
        <Search size={17} aria-hidden />
        <input
          data-initial-focus
          type="search"
          placeholder="搜索对话、任务、草稿或分支"
          aria-label="搜索对话"
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            setEdit(undefined);
          }}
        />
      </label>
      <div className={styles.results} aria-busy={query !== search} data-lenis-prevent data-assistant-edit={edit?.type}>
        {!threads.length && (
          <p className={styles.noResults}>{search.trim() ? "没有匹配的对话" : "发送第一条消息后，对话会出现在这里"}</p>
        )}
        {threads.map((thread) => {
          const title = threadTitle(thread);
          const match = thread.match;
          const preview = match && (
            <>
              {match.before}
              <mark>{match.hit}</mark>
              {match.after}
            </>
          );
          const active = thread.id === session.threadId;
          const editing = edit?.id === thread.id ? edit.type : undefined;
          return (
            <div className={styles.historyRow} key={thread.id} data-current={active}>
              {editing === "rename" ? (
                <form
                  className={styles.rename}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const title = String(new FormData(e.currentTarget).get("title")).trim();
                    if (title) run({ type: "rename", id: thread.id, title });
                  }}
                >
                  <input
                    autoFocus
                    name="title"
                    aria-label="对话标题"
                    defaultValue={title}
                    required
                    maxLength={80}
                    pattern=".*\S.*"
                  />
                  <button type="submit" className={styles.iconButton} aria-label="保存标题">
                    <Check size={17} />
                  </button>
                  <button
                    type="button"
                    className={styles.iconButton}
                    aria-label="取消重命名"
                    onClick={() => setEdit(undefined)}
                  >
                    <X size={17} />
                  </button>
                </form>
              ) : editing === "delete" ? (
                <div className={styles.deleteRow}>
                  <p>删除「{title}」和其中的草稿？已保存的任务会保留。</p>
                  <div className={styles.dialogActions}>
                    <button type="button" autoFocus className={styles.secondary} onClick={() => setEdit(undefined)}>
                      取消
                    </button>
                    <button
                      type="button"
                      className={styles.danger}
                      onClick={() => run({ type: "delete", id: thread.id })}
                    >
                      确认删除
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    className={styles.result}
                    aria-current={active}
                    disabled={!active && readonly}
                    onClick={active ? onClose : () => run({ type: "open", id: thread.id })}
                  >
                    <MessageSquareText size={18} />
                    <span>
                      <strong title={title}>{match?.kind === "标题" ? preview : title}</strong>
                      {match && match.kind !== "标题" && (
                        <small className={styles.match}>
                          {match.kind} · {preview}
                        </small>
                      )}
                      <small>
                        {active && "当前对话 · "}
                        {thread.updatedAt && dateFormat.format(new Date(thread.updatedAt))} · {thread.messages.length}{" "}
                        条消息
                      </small>
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={readonly}
                    className={styles.iconButton}
                    aria-label={`重命名「${title}」`}
                    title="重命名"
                    onClick={() => setEdit({ type: "rename", id: thread.id })}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    disabled={readonly}
                    className={styles.iconButton}
                    aria-label={`删除「${title}」`}
                    title="删除"
                    onClick={() => setEdit({ type: "delete", id: thread.id })}
                  >
                    <Trash2 size={16} />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          暂时无法保存修改，请检查浏览器存储空间或刷新页面。
        </p>
      )}
      <div className={styles.syncDetail}>
        {cloudStatus === "local" ? <HardDrive size={15} /> : <Cloud size={15} />}
        <span>{cloudLabels[cloudStatus]}</span>
        {cloudStatus !== "local" && <span>已用 {usage}%</span>}
      </div>
    </AssistantDialog>
  );
}
