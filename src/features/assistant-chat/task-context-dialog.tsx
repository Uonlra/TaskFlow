"use client";

import { ChevronLeft, ChevronRight, ExternalLink, ListTodo, Search, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { useKeyedQuery } from "@/shared/hooks/use-keyed-query";
import { ROUTES } from "@/shared/lib/constants/routes";

import styles from "./assistant-chat.module.css";
import { assistantRequestError, fetchFocus, findPlanningTasks } from "./assistant-client";
import { AssistantDialog } from "./assistant-elements";
import { formatEvolutionRange } from "./evolution-summary-card-data";
import { taskEvolutionFiltersSchema, type TaskEvolutionFilters } from "./task-evolution-filters";
import { taskContextLimit, type FocusedAssistantTask } from "./task-focus";

export type TaskContext = {
  task?: FocusedAssistantTask;
  basic?: boolean;
  backlog?: boolean;
  evolution?: { filters: TaskEvolutionFilters; timeZone?: string; compareBranchId?: string; needsScope?: boolean };
};

export function describeContext({ task, basic, backlog, evolution }: TaskContext) {
  if (evolution?.compareBranchId) return `分支对比 · ${task?.title}`;
  return [backlog && "待办摘要", task && (basic || evolution) && task.title, evolution && "演进摘要"]
    .filter(Boolean)
    .join(" · ");
}

export function taskContextBody({ task, basic, backlog, evolution }: TaskContext) {
  const compareBranchId = evolution?.compareBranchId;
  return {
    includeTasks: !compareBranchId && Boolean(backlog),
    focusedTaskId: basic && !compareBranchId ? task?.id : undefined,
    focusedEvolutionTaskId: evolution ? task?.id : undefined,
    evolutionFilters: evolution?.filters,
    compareBranchId,
    timeZone: evolution?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

type Props = {
  accountId: string;
  initial: TaskContext;
  followUp?: boolean;
  canSend: boolean;
  onApply: (value: TaskContext, compare: boolean) => void;
  onClose: () => void;
};

export function TaskContextDialog({ accountId, initial, followUp, canSend, onApply, onClose }: Props) {
  const [selection, setSelection] = useState(initial);
  const { task, basic, backlog, evolution } = selection;
  const [picking, setPicking] = useState(!task && !backlog);
  const filters = evolution?.filters ?? {};
  const invalid = !taskEvolutionFiltersSchema.safeParse(filters).success;
  const comparing = evolution?.compareBranchId !== undefined;
  const branchId = filters.scope?.type === "branch" ? filters.scope.branchId : undefined;
  const baseIndex = task?.branches.findIndex((branch) => branch.id === branchId) ?? -1;

  function updateFilters(changes: Partial<TaskEvolutionFilters>) {
    setSelection({
      ...selection,
      evolution: {
        ...evolution,
        filters: { ...filters, ...changes },
        needsScope: evolution?.needsScope && !("scope" in changes),
      },
    });
  }

  function chooseTask(task?: FocusedAssistantTask) {
    setSelection({ task, basic: Boolean(task), backlog });
    setPicking(false);
  }

  return (
    <AssistantDialog title={comparing ? "对比分支" : followUp ? "确认演进范围" : "关联任务"} onClose={onClose}>
      <div className={styles.contextBody} data-lenis-prevent>
        {!comparing && !followUp && (
          <label className={styles.checkRow}>
            <input
              type="checkbox"
              checked={Boolean(backlog)}
              onChange={(e) => setSelection({ ...selection, backlog: e.target.checked })}
            />
            <span>
              <strong>共享待办摘要</strong>
              <small>按截止日期取最多 {taskContextLimit} 条未完成任务，包含标题、状态、优先级和日期。</small>
            </span>
          </label>
        )}
        {!picking && task && (
          <div className={styles.selectedTask}>
            <ListTodo size={18} />
            <Link
              title="返回任务详情"
              target="_blank"
              rel="noopener noreferrer"
              prefetch={false}
              href={`${ROUTES.tasks}/${encodeURIComponent(task.id)}`}
            >
              {task.title} <ExternalLink size={13} />
            </Link>
            {!comparing && !followUp && (
              <>
                <button type="button" className={styles.textButton} onClick={() => setPicking(true)}>
                  更换
                </button>
                <button type="button" aria-label="移除任务" className={styles.iconButton} onClick={() => chooseTask()}>
                  <X size={16} />
                </button>
              </>
            )}
          </div>
        )}
        {!task && !picking && (
          <button type="button" className={styles.secondary} onClick={() => setPicking(true)}>
            选择一项任务
          </button>
        )}
        {picking && (
          <TaskPicker accountId={accountId} onChoose={chooseTask} onBack={task ? () => setPicking(false) : undefined} />
        )}
        {task && !picking && !comparing && !followUp && (
          <>
            <label className={styles.checkRow}>
              <input
                type="checkbox"
                checked={Boolean(basic)}
                onChange={(e) => setSelection({ ...selection, basic: e.target.checked })}
              />
              <span>
                <strong>共享任务概况</strong>
                <small>标题、描述摘要、状态、优先级和日期</small>
              </span>
            </label>
            <label className={styles.checkRow}>
              <input
                type="checkbox"
                checked={Boolean(evolution)}
                onChange={(e) =>
                  setSelection({ ...selection, evolution: e.target.checked ? { filters: {} } : undefined })
                }
              />
              <span>
                <strong>共享演进摘要</strong>
                <small>任务标题及所选范围内的进展、分支和成果</small>
              </span>
            </label>
          </>
        )}
        {task && !picking && evolution && (
          <div className={styles.filters}>
            {comparing ? (
              <>
                <p>
                  基准分支 · 分支 {baseIndex + 1} · {task.branches[baseIndex]?.title}
                </p>
                <label>
                  对比分支
                  <select
                    value={evolution.compareBranchId}
                    onChange={(event) =>
                      setSelection({ ...selection, evolution: { ...evolution, compareBranchId: event.target.value } })
                    }
                  >
                    <option value="">请选择另一条分支</option>
                    {task.branches.map(
                      ({ id, title }, index) =>
                        id !== branchId && (
                          <option key={id} value={id}>
                            分支 {index + 1} · {title}
                          </option>
                        ),
                    )}
                  </select>
                </label>
                <small>
                  {formatEvolutionRange(filters)} · {evolution.timeZone}
                </small>
              </>
            ) : (
              <>
                {evolution.needsScope && (
                  <p role="alert" className={styles.error}>
                    原分支已不可用，请重新选择演进范围。
                  </p>
                )}
                <label>
                  演进范围
                  <select
                    value={
                      evolution.needsScope
                        ? "unavailable"
                        : branchId
                          ? `branch:${branchId}`
                          : (filters.scope?.type ?? "")
                    }
                    onChange={(e) => {
                      const value = e.target.value;
                      updateFilters({
                        scope: value.startsWith("branch:")
                          ? { type: "branch", branchId: value.slice(7) }
                          : value === "mainline"
                            ? { type: "mainline" }
                            : undefined,
                      });
                    }}
                  >
                    {evolution.needsScope && (
                      <option value="unavailable" disabled>
                        请选择范围
                      </option>
                    )}
                    <option value="">主线和所有分支</option>
                    <option value="mainline">仅主线</option>
                    {task.branches.map(({ id, title }, index) => (
                      <option key={id} value={`branch:${id}`}>
                        分支 {index + 1} · {title}
                      </option>
                    ))}
                  </select>
                </label>
                <div className={styles.draftOptions}>
                  <label>
                    开始日期
                    <input
                      type="date"
                      value={filters.fromDate ?? ""}
                      max={filters.throughDate}
                      onChange={(e) => updateFilters({ fromDate: e.target.value || undefined })}
                    />
                  </label>
                  <label>
                    结束日期
                    <input
                      type="date"
                      value={filters.throughDate ?? ""}
                      min={filters.fromDate}
                      onChange={(e) => updateFilters({ throughDate: e.target.value || undefined })}
                    />
                  </label>
                </div>
                {evolution.timeZone && <small>时区 {evolution.timeZone}</small>}
                {invalid && (
                  <p role="alert" className={styles.error}>
                    开始日期不能晚于结束日期。
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>
      <p className={styles.contextHint}>
        {comparing
          ? "仅将两条分支在所选范围内的记录发给 DeepSeek，用于本次对比。"
          : followUp
            ? "确认后，下一条消息会将所选范围的演进摘要发给 DeepSeek。"
            : "发送消息时，所选摘要会一并发给 DeepSeek。可随时在输入框中取消关联。"}
      </p>
      <div className={styles.dialogActions}>
        <button type="button" className={styles.secondary} onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className={styles.primary}
          disabled={
            invalid ||
            evolution?.needsScope ||
            (comparing && (!evolution?.compareBranchId || !canSend)) ||
            (picking && Boolean(task))
          }
          onClick={() => onApply(selection, comparing)}
        >
          {comparing
            ? "确认共享并生成对比"
            : followUp
              ? "确认共享演进摘要"
              : describeContext(selection)
                ? "确认共享"
                : "完成"}
        </button>
      </div>
    </AssistantDialog>
  );
}

function TaskPicker({
  accountId,
  onChoose,
  onBack,
}: {
  accountId: string;
  onChoose: (task: FocusedAssistantTask) => void;
  onBack?: () => void;
}) {
  const [text, setText] = useState("");
  const [page, setPage] = useState({ search: "", offset: 0 });
  const [choosing, setChoosing] = useState<string>();
  const [error, setError] = useState<string>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (text.trim() === page.search) return;
    const delay = setTimeout(() => setPage({ search: text.trim(), offset: 0 }), 240);
    return () => clearTimeout(delay);
  }, [text, page.search]);

  const result = useKeyedQuery({
    key: JSON.stringify([accountId, page]),
    enabled: true,
    load: useCallback((signal) => findPlanningTasks(accountId, page.search, page.offset, signal), [accountId, page]),
    formatError: assistantRequestError,
  });

  async function choose(id: string) {
    const controller = new AbortController();
    active.current = controller;
    setChoosing(id);
    setError(undefined);
    try {
      const task = await fetchFocus(accountId, id, controller.signal);
      if (!controller.signal.aborted) onChoose(task);
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(assistantRequestError(error));
        setChoosing(undefined);
      }
    }
  }

  return (
    <div className={styles.taskPicker}>
      <label className={styles.search}>
        <Search size={17} />
        <input
          type="search"
          aria-label="搜索任务"
          placeholder="搜索任务标题"
          maxLength={80}
          value={text}
          disabled={Boolean(choosing)}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.results} data-lenis-prevent>
        {result.isLoading || text.trim() !== page.search ? (
          <p className={styles.noResults} role="status">
            正在查找任务…
          </p>
        ) : result.error ? (
          <p className={styles.noResults} role="alert">
            {result.error}
            <button className={styles.textButton} type="button" onClick={() => void result.reload()}>
              重试
            </button>
          </p>
        ) : !result.data?.tasks.length ? (
          <p className={styles.noResults}>{page.search ? "没有匹配的任务" : "暂无可关联的任务"}</p>
        ) : (
          result.data.tasks.map((task) => (
            <button
              className={styles.result}
              key={task.id}
              type="button"
              disabled={Boolean(choosing)}
              onClick={() => void choose(task.id)}
            >
              <ListTodo size={17} />
              <span>
                <strong>{task.title}</strong>
                <small>
                  {choosing === task.id
                    ? "正在打开…"
                    : { todo: "待办", in_progress: "进行中", done: "已完成" }[task.status]}
                  {task.dueDate && ` · ${task.dueDate} 截止`}
                </small>
              </span>
              <ChevronRight size={15} />
            </button>
          ))
        )}
      </div>
      <div className={styles.pagination}>
        {onBack && (
          <button type="button" className={styles.textButton} onClick={onBack}>
            返回当前任务
          </button>
        )}
        {page.offset > 0 && (
          <button
            type="button"
            className={styles.textButton}
            disabled={Boolean(choosing)}
            onClick={() => setPage({ ...page, offset: Math.max(0, page.offset - 12) })}
          >
            <ChevronLeft size={15} />
            上一页
          </button>
        )}
        {result.data?.hasMore && (
          <button
            type="button"
            className={styles.textButton}
            disabled={Boolean(choosing)}
            onClick={() => setPage({ ...page, offset: page.offset + result.data!.tasks.length })}
          >
            下一页
            <ChevronRight size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
