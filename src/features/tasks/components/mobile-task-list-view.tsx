"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { TaskFormDialog } from "@/features/tasks/components/task-form-dialog";
import type { TaskFilters } from "@/features/tasks/types/task-filters";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { Task, TaskCategoryCounts, TaskListItem } from "@/features/tasks/types/task.types";
import { getTaskDueMeta } from "@/features/tasks/utils/task-deadline";
import { TASK_DUE_FILTERS } from "@/shared/lib/constants/query-params";
import { taskDetailFromListHref } from "@/features/tasks/utils/task-list-navigation";
import { getTaskListEmptyState } from "@/features/tasks/utils/task-list-query";
import { MobileTaskItemsSkeleton } from "@/features/tasks/components/task-page-skeleton";
import { DataEmptyState } from "@/shared/components/common/data-empty-state";
import { PageToolbar } from "@/shared/components/layout/page-toolbar";
import { TaskExplorationIndicator } from "./task-exploration-indicator";

type MobileTaskListViewProps = {
  backupActions?: ReactNode;
  tasks: TaskListItem[];
  totalCount: number;
  categoryCounts?: TaskCategoryCounts;
  page?: number;
  pageSize?: number;
  hasNext?: boolean;
  filters: TaskFilters;
  isLoading: boolean;
  hasLoadError?: boolean;
  hasUnavailableTasks?: boolean;
  onFiltersChange: (filters: TaskFilters) => void;
  onSearchChange?: (value: string, isComposing?: boolean) => void;
  onResetFilters?: () => void;
  onPageChange?: (page: number) => void;
  onCreateTask: (values: TaskFormValues) => void | Promise<void>;
  onUpdateStatus: (id: string, status: Task["status"]) => void | Promise<void>;
  onPreviewTask?: (task: Task) => void;
  listQuery?: string;
  selectedTaskId?: string;
  onNavigateToTask?: (task: Task) => void;
};

type QuickFilter = {
  key: string;
  label: string;
  filters: Partial<TaskFilters>;
};

const quickFilters: QuickFilter[] = [
  { key: "near", label: "近期", filters: { status: "active", due: TASK_DUE_FILTERS.near, sort: "due_asc" } },
  { key: "active", label: "未完成", filters: { status: "active", due: "", sort: "created_asc" } },
  { key: "done", label: "已完成", filters: { status: "done", due: "", sort: "updated_desc" } },
  { key: "all", label: "全部", filters: { status: "all", due: "", sort: "created_asc" } },
];

const priorityLabel: Record<Task["priority"], string> = {
  high: "高",
  medium: "中",
  low: "低",
};

const statusLabel: Record<Task["status"], string> = {
  todo: "待办",
  in_progress: "进行中",
  done: "完成",
};

export function MobileTaskListView({
  backupActions,
  tasks,
  totalCount,
  categoryCounts,
  page = 1,
  pageSize = 50,
  hasNext = false,
  filters,
  isLoading,
  hasLoadError = false,
  hasUnavailableTasks = false,
  onFiltersChange,
  onSearchChange = (query) => onFiltersChange({ ...filters, query }),
  onResetFilters,
  onPageChange,
  onCreateTask,
  onUpdateStatus,
  onPreviewTask = () => {},
  listQuery,
  selectedTaskId,
  onNavigateToTask,
}: MobileTaskListViewProps) {
  const workspaceTotal = categoryCounts?.all ?? totalCount;
  const emptyState = getTaskListEmptyState(workspaceTotal);
  const selectedQuickFilter = getSelectedQuickFilter(filters);

  const handleQuickFilter = (item: QuickFilter) => {
    onFiltersChange({
      ...filters,
      tag: "",
      priority: "all",
      due: "",
      risk: "",
      date: "",
      range: "",
      ...item.filters,
    });
  };

  return (
    <section
      className={isLoading ? "mobile-task-list mobile-task-list--refreshing" : "mobile-task-list"}
      aria-label="移动端任务列表"
    >
      <PageToolbar
        accessibleTitle="任务"
        className="mobile-task-list__toolbar"
        context={
          <label className="mobile-task-list__search">
            <span aria-hidden="true" />
            <input
              type="search"
              value={filters.query}
              onChange={(event) => onSearchChange(event.target.value)}
              onCompositionStart={(event) => onSearchChange(event.currentTarget.value, true)}
              onCompositionEnd={(event) => onSearchChange(event.currentTarget.value, false)}
              placeholder="搜索任务、标签"
              aria-label="搜索任务"
            />
          </label>
        }
        secondaryActions={backupActions}
        primaryAction={
          <TaskFormDialog
            onSubmitTask={onCreateTask}
            triggerLabel="新增"
            triggerAriaLabel="新增任务"
            triggerIconOnly
            triggerClassName="mobile-add-task-button tesla-action tesla-action--primary"
          />
        }
      />

      <nav className="mobile-task-list__chips" aria-label="任务分类">
        {quickFilters.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={selectedQuickFilter === item.key}
            className={selectedQuickFilter === item.key ? "mobile-task-list__chip is-active" : "mobile-task-list__chip"}
            onClick={() => handleQuickFilter(item)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className="mobile-task-list__stats" role="group" aria-label="工作区任务统计">
        <span className="mobile-task-list__count">
          {isLoading ? "加载中" : hasLoadError ? "—" : `${totalCount} 项`}
        </span>
        <StatItem label="待办" value={categoryCounts?.active} />
        <StatItem label="完成" value={categoryCounts?.done} />
        <StatItem label="高优先待办" value={categoryCounts?.activeHigh} />
      </div>

      <div className="mobile-task-list__items" aria-busy={isLoading}>
        {tasks.length ? (
          tasks.map((task) => (
            <MobileTaskItem
              key={task.id}
              task={task}
              selected={selectedTaskId === task.id}
              href={taskDetailFromListHref(task.id, listQuery)}
              onNavigateToTask={onNavigateToTask}
              onUpdateStatus={onUpdateStatus}
              onPreviewTask={onPreviewTask}
            />
          ))
        ) : isLoading ? (
          <MobileTaskItemsSkeleton />
        ) : hasLoadError || hasUnavailableTasks ? null : (
          <DataEmptyState
            variant="table"
            title={emptyState.title}
            description={emptyState.description}
            action={
              workspaceTotal > 0 && onResetFilters ? (
                <button type="button" onClick={onResetFilters}>
                  清除筛选
                </button>
              ) : null
            }
          />
        )}
      </div>
      {onPageChange && totalCount > pageSize ? (
        <nav className="task-pagination task-pagination--mobile" aria-label="任务分页">
          <button type="button" disabled={isLoading || page <= 1} onClick={() => onPageChange(page - 1)}>
            上一页
          </button>
          <span>
            第 {page} / {Math.max(1, Math.ceil(totalCount / pageSize))} 页
          </span>
          <button type="button" disabled={isLoading || !hasNext} onClick={() => onPageChange(page + 1)}>
            下一页
          </button>
        </nav>
      ) : null}
    </section>
  );
}

function StatItem({ label, value }: { label: string; value?: number }) {
  return (
    <span className="mobile-task-list__stat">
      <strong>{value ?? "—"}</strong>
      <small>{label}</small>
    </span>
  );
}

function MobileTaskItem({
  task,
  selected,
  href,
  onNavigateToTask,
  onUpdateStatus,
  onPreviewTask,
}: {
  task: TaskListItem;
  selected: boolean;
  href: string;
  onNavigateToTask?: (task: Task) => void;
  onUpdateStatus: (id: string, status: Task["status"]) => void | Promise<void>;
  onPreviewTask: (task: Task) => void;
}) {
  const dueMeta = getTaskDueMeta(task);
  const nextStatus = task.status === "done" ? "todo" : "done";
  const hasEvolution = Boolean(task.evolution || task.hasEvolution);

  return (
    <article
      className={`mobile-task-item mobile-task-item--${task.priority}${task.status === "done" ? " mobile-task-item--done" : ""}${selected ? " is-selected" : ""}`}
    >
      <button
        type="button"
        className="mobile-task-item__check"
        aria-label={hasEvolution ? "进入任务验收" : task.status === "done" ? "标记为未完成" : "标记为完成"}
        aria-pressed={task.status === "done"}
        onClick={() => (hasEvolution ? onPreviewTask(task) : onUpdateStatus(task.id, nextStatus))}
      />
      <Link
        href={href}
        className="mobile-task-item__body"
        aria-current={selected || undefined}
        onNavigate={() => onNavigateToTask?.(task)}
      >
        <span className="mobile-task-item__main">
          <strong>{task.title}</strong>
          <small>{formatTaskMeta(task, dueMeta.label)}</small>
          <TaskExplorationIndicator task={task} />
        </span>
        <span className="mobile-task-item__meta">
          <span className="mobile-task-item__priority">{priorityLabel[task.priority]}</span>
          {task.tags.slice(0, 2).map((tag) => (
            <span key={tag} className="mobile-task-item__tag">
              #{tag}
            </span>
          ))}
        </span>
      </Link>
    </article>
  );
}

function getSelectedQuickFilter(filters: TaskFilters) {
  if (filters.status === "done") {
    return "done";
  }

  if (filters.due === TASK_DUE_FILTERS.near) {
    return "near";
  }

  if (filters.status === "active") {
    return "active";
  }

  if (
    filters.tag === "" &&
    filters.status === "all" &&
    filters.priority === "all" &&
    filters.due === "" &&
    filters.risk === "" &&
    filters.date === "" &&
    filters.range === ""
  ) {
    return "all";
  }

  return "";
}

function formatTaskMeta(task: Task, dueLabel: string) {
  const parts = [dueLabel, statusLabel[task.status]];

  if (task.tags.length > 2) {
    parts.push(`${task.tags.length} 标签`);
  }

  return parts.join(" · ");
}
