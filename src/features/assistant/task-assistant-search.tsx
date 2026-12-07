import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { ApiRequestError } from "@/shared/lib/api/client";
import {
  MAX_ASSISTANT_SEARCH_LENGTH,
  readTaskSearchCommand,
  type AssistantSearchPage,
  type AssistantSearchTask,
  type SearchAssistantTasks,
} from "./task-search-contract";
import styles from "./task-assistant-panel.module.css";

type SearchRequest = { query: string; page: number };
type Reply = { request: SearchRequest; result: AssistantSearchPage } | { request: SearchRequest; error: string };
const statusNames = { todo: "待办", in_progress: "进行中", done: "已完成" };
const priorityNames = { low: "低优先级", medium: "中优先级", high: "高优先级" };

export function TaskAssistantSearch({
  initialQuery,
  onSearch,
  taskLink,
}: {
  initialQuery: string;
  onSearch: SearchAssistantTasks;
  taskLink: (task: AssistantSearchTask) => ReactNode;
}) {
  const [text, setText] = useState(initialQuery);
  const [request, setRequest] = useState<SearchRequest | null>(() =>
    initialQuery && initialQuery.length <= MAX_ASSISTANT_SEARCH_LENGTH ? { query: initialQuery, page: 1 } : null,
  );
  const [reply, setReply] = useState<Reply | null>(null);
  const search = useEffectEvent(onSearch);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function run(current: SearchRequest) {
      try {
        const result = await search(current.query, current.page, signal);
        if (!signal.aborted) setReply({ request: current, result });
      } catch (error) {
        if (!signal.aborted)
          setReply({
            request: current,
            error: error instanceof ApiRequestError ? error.message : "搜索失败，请重试。",
          });
      }
    }
    void run(request);
    return () => controller.abort();
  }, [request]);

  const visible = reply?.request === request ? reply : null;
  const data = visible && "result" in visible ? visible.result : null;
  // The initial value has already been extracted from the task instruction.
  const keyword = text === initialQuery ? text.trim() : (readTaskSearchCommand(text, true) ?? text.trim());
  const tooLong = keyword.length > MAX_ASSISTANT_SEARCH_LENGTH;
  return (
    <>
      <form
        className={styles.form}
        role="search"
        aria-label="搜索当前工作区"
        onSubmit={(event) => {
          event.preventDefault();
          if (keyword && !tooLong) setRequest({ query: keyword, page: 1 });
        }}
      >
        <label className={styles.field}>
          关键词
          <input
            type="search"
            autoFocus
            value={text}
            placeholder="标题、描述或标签"
            onChange={(event) => {
              setText(event.target.value);
              setRequest(null);
            }}
          />
        </label>
        {tooLong && (
          <p className={styles.feedback} role="alert">
            关键词最多 {MAX_ASSISTANT_SEARCH_LENGTH} 个字符。
          </p>
        )}
        <div className={styles.actions}>
          <button
            type="submit"
            className="tesla-action tesla-action--primary"
            disabled={!keyword || tooLong || Boolean(request && !visible)}
          >
            搜索
          </button>
        </div>
      </form>
      {request && !visible && (
        <p className={styles.hint} role="status">
          正在搜索…
        </p>
      )}
      {visible && "error" in visible && (
        <div className={styles.feedback}>
          <p role="alert">{visible.error}</p>
          <button type="button" className={styles.secondary} onClick={() => setRequest({ ...visible.request })}>
            重试搜索
          </button>
        </div>
      )}
      {data && request && (
        <section className={styles.result} aria-label="搜索结果">
          <p className={styles.hint} role="status">
            {data.total
              ? `找到 ${data.total} 条与「${request.query}」匹配的任务`
              : `没有找到与「${request.query}」匹配的任务。`}
          </p>
          {data.tasks.length > 0 && (
            <ul className={styles.matches}>
              {data.tasks.map((task) => (
                <li key={task.id}>
                  {taskLink(task)}
                  <span className={styles.hint}>
                    {statusNames[task.status]} · {priorityNames[task.priority]}
                    {task.dueDate && " · 截止 " + task.dueDate}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {(data.page > 1 || data.hasNext) && (
            <nav aria-label="搜索结果分页" className={styles.actions}>
              <button
                type="button"
                className={styles.secondary}
                disabled={data.page <= 1}
                onClick={() => setRequest({ query: request.query, page: data.page - 1 })}
              >
                上一页
              </button>
              <span className={styles.hint}>第 {data.page} 页</span>
              <button
                type="button"
                className={styles.secondary}
                disabled={!data.hasNext}
                onClick={() => setRequest({ query: request.query, page: data.page + 1 })}
              >
                下一页
              </button>
            </nav>
          )}
        </section>
      )}
    </>
  );
}
