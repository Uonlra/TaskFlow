"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

import type { Task, TaskListItem } from "@/features/tasks/types/task.types";
import { parseTaskDueDateValue } from "@/features/tasks/utils/task-date-filters";
import { getTaskDueMeta } from "@/features/tasks/utils/task-deadline";
import { TaskExplorationIndicator } from "./task-exploration-indicator";

type DesktopTaskTableEmptyState = {
  title: string;
  description: string;
};

type DesktopTaskTableProps = {
  tasks: TaskListItem[];
  emptyState: DesktopTaskTableEmptyState;
  selectedTaskId: string | null;
  onSelectTask: (taskId: string) => void;
  onOpenRelations?: (taskId: string) => void;
  onPreviewTask?: (task: Task) => void;
  onUpdateStatus: (id: string, status: Task["status"]) => void | Promise<void>;
  scrollPositionRef: { current: number };
  scrollBodyRef?: RefObject<HTMLDivElement | null>;
  compact?: boolean;
};

const priorityLabel: Record<Task["priority"], string> = {
  high: "高",
  medium: "中",
  low: "低",
};

const statusLabel: Record<Task["status"], string> = {
  todo: "待开始",
  in_progress: "进行中",
  done: "已完成",
};

export function DesktopTaskTable({
  tasks,
  emptyState,
  selectedTaskId,
  onSelectTask,
  onOpenRelations,
  onPreviewTask = () => {},
  onUpdateStatus,
  scrollPositionRef,
  scrollBodyRef,
  compact = false,
}: DesktopTaskTableProps) {
  const internalBodyRef = useRef<HTMLDivElement>(null);
  const bodyRef = scrollBodyRef ?? internalBodyRef;

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) {
      return;
    }

    const maxScrollTop = Math.max(0, body.scrollHeight - body.clientHeight);
    body.scrollTop = Math.min(scrollPositionRef.current, maxScrollTop);
  }, [bodyRef, scrollPositionRef, tasks]);

  if (!tasks.length) {
    return (
      <div className="desktop-task-empty">
        <strong>{emptyState.title}</strong>
        <span>{emptyState.description}</span>
      </div>
    );
  }

  return (
    <div className="desktop-task-table" role="table" aria-label="任务列表">
      <div className="desktop-task-table__viewport">
        <div className="desktop-task-table__head" role="row">
          <span role="columnheader">
            <span className="visually-hidden">完成状态</span>
          </span>
          <span role="columnheader">任务</span>
          {!compact ? <span role="columnheader">标签</span> : null}
          <span role="columnheader" className="desktop-task-table__deadline">
            截止时间
          </span>
          <span role="columnheader">优先级</span>
          <span role="columnheader">状态</span>
          <span role="columnheader">操作</span>
        </div>

        <div
          ref={bodyRef}
          className="desktop-task-table__body"
          role="rowgroup"
          tabIndex={0}
          aria-label="可滚动任务列表"
          data-lenis-prevent-wheel="true"
          onScroll={(event) => {
            scrollPositionRef.current = event.currentTarget.scrollTop;
          }}
        >
          {tasks.map((task) => (
            <DesktopTaskRow
              key={task.id}
              task={task}
              compact={compact}
              selected={task.id === selectedTaskId}
              onSelectTask={onSelectTask}
              onOpenRelations={onOpenRelations}
              onPreviewTask={onPreviewTask}
              onUpdateStatus={onUpdateStatus}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function DesktopTaskRow({
  task,
  compact,
  selected,
  onSelectTask,
  onOpenRelations,
  onPreviewTask,
  onUpdateStatus,
}: {
  task: TaskListItem;
  compact: boolean;
  selected: boolean;
  onSelectTask: (taskId: string) => void;
  onOpenRelations?: (taskId: string) => void;
  onPreviewTask: (task: Task) => void;
  onUpdateStatus: (id: string, status: Task["status"]) => void | Promise<void>;
}) {
  const dueMeta = getTaskDueMeta(task);
  const nextStatus = task.status === "done" ? "todo" : "done";
  const hasEvolution = Boolean(task.evolution || task.hasEvolution);

  return (
    <div
      className={["desktop-task-table__row", selected ? "is-selected" : "", task.status === "done" ? "is-done" : ""]
        .filter(Boolean)
        .join(" ")}
      data-task-row="true"
      role="row"
      tabIndex={0}
      aria-selected={selected}
      onClick={() => {
        onSelectTask(task.id);
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelectTask(task.id);
        }
      }}
    >
      <span role="cell" className="desktop-task-table__check-cell">
        <button
          type="button"
          className="desktop-task-check"
          aria-label={hasEvolution ? "进入任务验收" : task.status === "done" ? "标记为未完成" : "标记为完成"}
          title={hasEvolution ? "在详情中验收或重新打开任务" : undefined}
          aria-pressed={task.status === "done"}
          onClick={(event) => {
            event.stopPropagation();
            if (hasEvolution) onPreviewTask(task);
            else void onUpdateStatus(task.id, nextStatus);
          }}
        />
      </span>

      <span role="cell" className="desktop-task-table__task-cell">
        <strong title={task.title}>{task.title}</strong>
        {task.evolution?.branches.length || task.hasEvolution ? (
          <TaskExplorationIndicator task={task} onOpen={() => (onOpenRelations ?? onSelectTask)(task.id)} />
        ) : task.description.trim() ? (
          <small title={task.description}>{task.description}</small>
        ) : null}
        {compact && task.tags.length ? (
          <small className="desktop-task-table__inline-tags" title={task.tags.join("、")}>
            {task.tags.join(" · ")}
          </small>
        ) : null}
      </span>

      {!compact ? (
        <span
          role="cell"
          className="desktop-task-table__tags"
          title={task.tags.length ? task.tags.join("、") : undefined}
        >
          {task.tags.length ? (
            <>
              {task.tags.slice(0, 2).map((tag) => (
                <span key={tag} className="desktop-task-chip">
                  {tag}
                </span>
              ))}
              {task.tags.length > 2 ? (
                <span className="desktop-task-chip desktop-task-chip--muted">+{task.tags.length - 2}</span>
              ) : null}
            </>
          ) : (
            <span className="desktop-task-table__placeholder" aria-label="无标签">
              —
            </span>
          )}
        </span>
      ) : null}

      <span role="cell" className={`desktop-task-table__deadline desktop-task-due desktop-task-due--${dueMeta.tone}`}>
        {task.dueDate ? (
          <time dateTime={task.dueDate} title={task.dueDate}>
            {formatDueLabel(task, dueMeta.label)}
          </time>
        ) : (
          <span className="desktop-task-table__placeholder" aria-label="未设置截止时间">
            —
          </span>
        )}
      </span>

      <span role="cell" className="desktop-task-priority">
        <span className={`desktop-task-priority__dot desktop-task-priority__dot--${task.priority}`} />
        {priorityLabel[task.priority]}
      </span>

      <span role="cell">
        <span className={`desktop-task-status desktop-task-status--${task.status}`}>{statusLabel[task.status]}</span>
      </span>

      <span role="cell" className="desktop-task-table__actions">
        <button
          type="button"
          aria-label="打开任务详情"
          title="打开任务详情"
          onClick={(event) => {
            event.stopPropagation();
            onPreviewTask(task);
          }}
        >
          ...
        </button>
      </span>
    </div>
  );
}

function formatDueLabel(task: Task, fallback: string) {
  if (!task.dueDate) {
    return fallback;
  }

  const date = parseTaskDueDateValue(task.dueDate);

  if (!date) {
    return fallback;
  }

  const today = startOfDay(new Date());
  const dueDate = startOfDay(date);
  const diffDays = Math.round((dueDate.getTime() - today.getTime()) / 86400000);

  if (diffDays === 0 && task.status !== "done") {
    return "今天";
  }

  if (diffDays === 1 && task.status !== "done") {
    return "明天";
  }

  return `${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")}`;
}

function startOfDay(value: Date) {
  const next = new Date(value);
  next.setHours(0, 0, 0, 0);
  return next;
}
