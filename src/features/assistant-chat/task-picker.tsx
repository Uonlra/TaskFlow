"use client";

import { ChevronLeft, ChevronRight, ListTodo, Search } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { useKeyedQuery } from "@/shared/hooks/use-keyed-query";

import styles from "./assistant-chat.module.css";
import { assistantRequestError, fetchFocus, findPlanningTasks } from "./assistant-client";
import {
  taskContextLimit,
  taskPickerPageSize,
  type FocusedAssistantTask,
  type PlanningScope,
  type TaskChoice,
} from "./task-focus";

type Props = { accountId: string } & (
  | { multiple?: false; onChoose: (task: FocusedAssistantTask) => void; onBack?: () => void }
  | { multiple: true; selected: TaskChoice[]; onChange: (tasks: TaskChoice[]) => void }
);

const scopes = [
  ["all", "全部"],
  ["today", "今天"],
  ["overdue", "已逾期"],
  ["high", "高优先级"],
] as const;

function TaskDay({ day, label }: { day: string; label: string }) {
  const short = day.startsWith(`${new Date().getFullYear()}-`) ? day.slice(5) : day;
  return (
    <time dateTime={day} title={day}>
      {" "}
      · {label} {short}
    </time>
  );
}

export function TaskPicker(props: Props) {
  const { accountId, multiple } = props;
  const [text, setText] = useState("");
  const [page, setPage] = useState({ search: "", offset: 0 });
  const [scope, setScope] = useState<PlanningScope>("all");
  const [showSelected, setShowSelected] = useState(false);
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
    key: JSON.stringify([accountId, page, multiple && scope]),
    enabled: !showSelected,
    load: useCallback(
      (signal) => findPlanningTasks(accountId, page.search, page.offset, signal, multiple ? scope : undefined),
      [accountId, page, multiple, scope],
    ),
    formatError: assistantRequestError,
  });

  const selected = props.multiple ? props.selected : [];
  const ids = new Set(selected.map(({ id }) => id));
  const loading = !showSelected && (result.isLoading || text.trim() !== page.search);
  const tasks = showSelected ? selected : loading || result.error ? [] : (result.data?.tasks ?? []);
  const unselected = tasks.filter((task) => !ids.has(task.id));
  const remaining = taskContextLimit - selected.length;

  function togglePage() {
    if (!props.multiple) return;
    if (unselected.length) {
      if (unselected.length <= remaining) props.onChange([...selected, ...unselected]);
    } else {
      const pageIds = new Set(tasks.map((task) => task.id));
      props.onChange(selected.filter((task) => !pageIds.has(task.id)));
    }
  }

  async function choose(id: string) {
    if (props.multiple || choosing) return;
    const controller = new AbortController();
    active.current = controller;
    setChoosing(id);
    setError(undefined);
    try {
      const task = await fetchFocus(accountId, id, controller.signal);
      if (!controller.signal.aborted) props.onChoose(task);
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(assistantRequestError(error));
        setChoosing(undefined);
      }
    }
  }

  return (
    <div className={styles.taskPicker}>
      {multiple && (
        <div className={styles.scopeOptions} role="group" aria-label="待办筛选">
          {scopes.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={!showSelected && scope === value}
              onClick={() => {
                setShowSelected(false);
                setScope(value);
                setPage({ search: text.trim(), offset: 0 });
              }}
            >
              {label}
            </button>
          ))}
          <button type="button" aria-pressed={showSelected} onClick={() => setShowSelected(!showSelected)}>
            已选 {selected.length}
          </button>
        </div>
      )}
      {!showSelected && (
        <label className={styles.search}>
          <Search size={17} />
          <input
            type="search"
            aria-label="搜索任务"
            placeholder={multiple ? "在未完成任务中搜索" : "搜索任务标题"}
            maxLength={80}
            value={text}
            disabled={Boolean(choosing)}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      )}
      {props.multiple && (
        <div className={styles.selectionBar}>
          <span role="status">
            已选 {selected.length} / {taskContextLimit}
            {remaining === 0
              ? " · 已达上限"
              : !showSelected && unselected.length > remaining
                ? ` · 还可选 ${remaining} 项`
                : !showSelected && !loading && !result.error && result.data?.total !== undefined
                  ? ` · 共 ${result.data.total} 项`
                  : ""}
          </span>
          {!showSelected && tasks.length > 0 && (
            <button
              type="button"
              disabled={unselected.length > remaining}
              title={unselected.length > remaining ? `最多还能选 ${remaining} 项` : undefined}
              onClick={togglePage}
            >
              {unselected.length ? "全选本页" : "取消本页"}
            </button>
          )}
          {selected.length > 0 && (
            <button type="button" onClick={() => props.onChange([])}>
              清空已选
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.results} data-lenis-prevent key={JSON.stringify([page, scope, showSelected])}>
        {loading ? (
          <p className={styles.noResults} role="status">
            正在查找任务…
          </p>
        ) : !showSelected && result.error ? (
          <p className={styles.noResults} role="alert">
            {result.error}
            <button className={styles.textButton} type="button" onClick={() => void result.reload()}>
              重试
            </button>
          </p>
        ) : !tasks.length ? (
          <p className={styles.noResults}>
            {showSelected ? "暂未勾选待办" : page.search || multiple ? "没有匹配的任务" : "暂无可关联的任务"}
          </p>
        ) : (
          tasks.map((task) => {
            const checked = ids.has(task.id);
            const label = (
              <span>
                <strong title={task.title}>{task.title}</strong>
                <small>
                  {choosing === task.id
                    ? "正在打开…"
                    : { todo: "待办", in_progress: "进行中", done: "已完成" }[task.status]}
                  {task.priority === "high" && <b> · 高优先级</b>}
                  {task.plannedDate && <TaskDay day={task.plannedDate} label="计划" />}
                  {task.dueDate && <TaskDay day={task.dueDate} label="截止" />}
                </small>
              </span>
            );
            return props.multiple ? (
              <label className={styles.result} key={task.id} data-selected={checked}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && remaining === 0}
                  onChange={() =>
                    props.onChange(checked ? selected.filter(({ id }) => id !== task.id) : [...selected, task])
                  }
                />
                {label}
              </label>
            ) : (
              <button
                className={styles.result}
                key={task.id}
                type="button"
                disabled={Boolean(choosing)}
                onClick={() => void choose(task.id)}
              >
                <ListTodo size={17} />
                {label}
                <ChevronRight size={15} />
              </button>
            );
          })
        )}
      </div>
      {!showSelected && (
        <div className={styles.pagination}>
          {!props.multiple && props.onBack && (
            <button type="button" className={styles.textButton} onClick={props.onBack}>
              返回当前任务
            </button>
          )}
          {page.offset > 0 && (
            <button
              type="button"
              className={styles.textButton}
              disabled={Boolean(choosing) || loading}
              onClick={() => setPage({ ...page, offset: Math.max(0, page.offset - taskPickerPageSize) })}
            >
              <ChevronLeft size={15} /> 上一页
            </button>
          )}
          {result.data?.hasMore && !loading && !result.error && (
            <button
              type="button"
              className={styles.textButton}
              disabled={Boolean(choosing)}
              onClick={() => setPage({ ...page, offset: page.offset + tasks.length })}
            >
              下一页 <ChevronRight size={15} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
