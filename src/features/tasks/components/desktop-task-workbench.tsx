"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import dynamic from "next/dynamic";
import { PanelRightOpen } from "lucide-react";

import { CustomSelect } from "@/shared/components/common/custom-select";
import { DataEmptyState } from "@/shared/components/common/data-empty-state";
import { DesktopTaskTable } from "@/features/tasks/components/desktop-task-table";
import { DesktopTaskTableSkeleton, TaskDetailPanelSkeleton } from "@/features/tasks/components/task-page-skeleton";
import type { TaskFilters } from "@/features/tasks/types/task-filters";
import { TaskFormDialog } from "@/features/tasks/components/task-form-dialog";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { Task, TaskCategoryCounts, TaskListItem } from "@/features/tasks/types/task.types";
import { TaskBackupActions } from "@/features/tasks/components/task-backup-actions";
import type { TaskBackupRecord, TaskRestoreSummary } from "@/features/tasks/utils/task-backup";
import { downloadTaskBackup } from "@/features/tasks/utils/download-task-backup";
import { useToast } from "@/shared/providers/toast-provider";
import { buildTaskCategoryCounts, getTaskListEmptyState } from "@/features/tasks/utils/task-list-query";
import { PageToolbar } from "@/shared/components/layout/page-toolbar";
import type { TaskListReturnView } from "@/features/tasks/utils/task-list-navigation";
import { useKeyedQuery } from "@/shared/hooks/use-keyed-query";

const TaskDetailPanel = dynamic(
  () => import("@/features/tasks/components/task-detail-panel").then((module) => module.TaskDetailPanel),
  { loading: () => <TaskDetailPanelSkeleton /> },
);

type DesktopTaskWorkbenchProps = {
  tasks: TaskListItem[];
  totalCount?: number;
  categoryCounts?: TaskCategoryCounts;
  page?: number;
  pageSize?: number;
  hasNext?: boolean;
  onPageChange?: (page: number) => void;
  onExportTasks?: () => void | Promise<void>;
  totalTasks?: Task[];
  filters: TaskFilters;
  isLoading: boolean;
  hasLoadError?: boolean;
  hasUnavailableTasks?: boolean;
  onFiltersChange: (filters: TaskFilters) => void;
  onSearchChange?: (value: string, isComposing?: boolean) => void;
  onResetFilters: () => void;
  onCreateTask: (values: TaskFormValues) => void | Promise<void>;
  onImportTasks: (tasks: TaskFormValues[]) => Promise<number>;
  onRestoreTasks: (tasks: TaskBackupRecord[]) => Promise<TaskRestoreSummary>;
  onUpdateTask: (id: string, values: TaskFormValues) => void | Promise<void>;
  onUpdateStatus: (id: string, status: Task["status"]) => void | Promise<void>;
  onDeleteTask: (id: string) => void | Promise<void>;
  onPreviewTask?: (task: Task) => void;
  listQuery?: string;
  onNavigateToTask?: (task: Task) => void;
  loadTaskDetails?: (taskId: string, signal: AbortSignal) => Promise<Task>;
  detailScope?: string;
  tableBodyRef?: RefObject<HTMLDivElement | null>;
  returnView?: TaskListReturnView | null;
};

const categoryTabs = [
  { value: "near", label: "近期" },
  { value: "active", label: "未完成" },
  { value: "done", label: "已完成" },
  { value: "all", label: "全部" },
] as const;

const DOCKED_DETAIL_MIN_WIDTH = 1080;

type CategoryTab = (typeof categoryTabs)[number]["value"];

export function DesktopTaskWorkbench({
  tasks,
  totalCount,
  categoryCounts,
  page = 1,
  pageSize = 50,
  hasNext = false,
  onPageChange,
  onExportTasks,
  totalTasks = tasks,
  filters,
  isLoading,
  hasLoadError = false,
  hasUnavailableTasks = false,
  onFiltersChange,
  onSearchChange = (query) => onFiltersChange({ ...filters, query }),
  onResetFilters,
  onCreateTask,
  onImportTasks,
  onRestoreTasks,
  onUpdateTask,
  onUpdateStatus,
  onDeleteTask,
  onPreviewTask = () => {},
  listQuery,
  onNavigateToTask,
  loadTaskDetails,
  detailScope,
  tableBodyRef,
  returnView = null,
}: DesktopTaskWorkbenchProps) {
  const { showToast } = useToast();
  const workbenchRef = useRef<HTMLElement>(null);
  const taskListScrollTopRef = useRef(0);
  const detailRegionRef = useRef<HTMLDivElement>(null);
  const detailOpenerRef = useRef<HTMLElement | null>(null);
  const openDetailButtonRef = useRef<HTMLButtonElement>(null);
  const taskListRegionRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState({ id: returnView?.taskId ?? null, returnView });
  const selectedTaskId = selection.id;
  const [detailOpen, setDetailOpen] = useState<boolean | null>(null);
  const [isDocked, setIsDocked] = useState(false);
  const showDetail = detailOpen ?? isDocked;
  const [relationsTarget, setRelationsTarget] = useState<{ id: string; requestId: string } | null>(null);
  const [canLoadDetail, setCanLoadDetail] = useState(false);
  const selectedTask = useMemo(
    () => tasks.find((task) => task.id === selectedTaskId) ?? tasks[0] ?? null,
    [selectedTaskId, tasks],
  );
  const detailId = selectedTask?.hasEvolution && !selectedTask.evolution ? selectedTask.id : null;
  const loadDetail = useCallback(
    async (signal: AbortSignal) => {
      if (!loadTaskDetails || !detailId) throw new Error("无法加载任务详情，请稍后再试。");
      return loadTaskDetails(detailId, signal);
    },
    [loadTaskDetails, detailId],
  );
  const detail = useKeyedQuery({
    key: detailId ? JSON.stringify([detailScope, detailId, selectedTask?.updatedAt]) : null,
    enabled: showDetail && canLoadDetail && Boolean(loadTaskDetails),
    load: loadDetail,
    formatError: formatTaskDetailError,
  });
  const category = getActiveCategory(filters);
  const resolvedTotalCount = totalCount ?? totalTasks.length;
  const computedCounts = useMemo(() => buildTaskCategoryCounts(totalTasks), [totalTasks]);
  const counts = categoryCounts ?? (isLoading || hasLoadError ? undefined : computedCounts);
  const emptyState = getTaskListEmptyState(counts?.all ?? 0);

  if (selection.returnView !== returnView) {
    setSelection({ id: returnView?.taskId ?? selection.id, returnView });
  } else if (!isLoading && selectedTaskId && !tasks.some((task) => task.id === selectedTaskId)) {
    setSelection({ id: null, returnView });
  }

  useLayoutEffect(() => {
    const workbench = workbenchRef.current;
    if (!workbench) return;
    const measure = () => setIsDocked(workbench.clientWidth >= DOCKED_DETAIL_MIN_WIDTH);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(workbench);
    if (!observer) window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      if (!observer) window.removeEventListener("resize", measure);
    };
  }, []);

  useLayoutEffect(() => {
    if (!returnView) return;
    taskListScrollTopRef.current = returnView.tableScrollTop;
    if (tableBodyRef?.current) tableBodyRef.current.scrollTop = returnView.tableScrollTop;
  }, [returnView, tableBodyRef]);

  useEffect(() => {
    if (!showDetail || canLoadDetail) return;

    const idleWindow = window as unknown as {
      requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (idleWindow.requestIdleCallback) {
      const idleId = idleWindow.requestIdleCallback(() => setCanLoadDetail(true), { timeout: 400 });
      return () => idleWindow.cancelIdleCallback?.(idleId);
    }

    const timeoutId = window.setTimeout(() => setCanLoadDetail(true), 0);
    return () => window.clearTimeout(timeoutId);
  }, [showDetail, canLoadDetail]);

  const openDetail = (id: string, openRelations = false) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && !detailRegionRef.current?.contains(active)) {
      detailOpenerRef.current = active;
    }
    setSelection({ id, returnView });
    setRelationsTarget(openRelations ? { id, requestId: crypto.randomUUID() } : null);
    setCanLoadDetail(true);
    if (!isDocked || detailOpen === false) setDetailOpen(true);

    if (!isDocked) {
      requestAnimationFrame(() => {
        const region = detailRegionRef.current;
        if (region && !region.contains(document.activeElement)) region.focus({ preventScroll: true });
      });
    }
  };

  const closeDetail = () => {
    setDetailOpen(false);
    setRelationsTarget(null);
    requestAnimationFrame(() => {
      const opener = detailOpenerRef.current;
      const target =
        opener?.isConnected && opener.getClientRects().length
          ? opener
          : ((isDocked ? openDetailButtonRef.current : null) ?? taskListRegionRef.current);
      target?.focus({ preventScroll: true });
    });
  };

  const handleCategoryChange = (value: CategoryTab) => {
    const nextFilters: TaskFilters = {
      ...filters,
      due: "",
      status: "all",
      risk: "",
      date: "",
      range: "",
      sort: value === "done" ? "updated_desc" : "created_asc",
    };

    if (value === "near") {
      nextFilters.status = "active";
      nextFilters.due = "near";
      nextFilters.sort = "due_asc";
    }

    if (value === "active") {
      nextFilters.status = "active";
    }

    if (value === "done") {
      nextFilters.status = "done";
    }

    onFiltersChange(nextFilters);
  };

  const handleExportTasks = async () => {
    if (onExportTasks) {
      await onExportTasks();
      return;
    }

    downloadTaskBackup(totalTasks);

    showToast({
      title: "任务已导出",
      description: `已导出 ${totalTasks.length} 项任务。`,
      tone: "success",
    });
  };

  return (
    <section
      ref={workbenchRef}
      className={`${tasks.length ? "desktop-task-workbench" : "desktop-task-workbench desktop-task-workbench--filtered-empty"}${
        isLoading ? " desktop-task-workbench--refreshing" : ""
      }${
        detailOpen === true
          ? " desktop-task-workbench--detail-open"
          : detailOpen === false
            ? " desktop-task-workbench--detail-hidden"
            : ""
      }`}
      data-layout={isDocked ? "docked" : "compact"}
      aria-label="桌面端任务工作台"
    >
      <PageToolbar
        accessibleTitle="任务"
        className="desktop-task-page-toolbar"
        context={
          <div className="desktop-task-tabs" aria-label="任务分类">
            {categoryTabs.map((tab) => (
              <button
                key={tab.value}
                type="button"
                aria-pressed={category === tab.value}
                className={category === tab.value ? "desktop-task-tabs__button is-active" : "desktop-task-tabs__button"}
                onClick={() => handleCategoryChange(tab.value)}
              >
                <span>{tab.label}</span>
                <strong>{counts?.[tab.value] ?? "—"}</strong>
              </button>
            ))}
          </div>
        }
        controls={
          <>
            <label className="desktop-task-search">
              <span aria-hidden="true" />
              <input
                value={filters.query}
                onChange={(event) => onSearchChange(event.target.value)}
                onCompositionStart={(event) => onSearchChange(event.currentTarget.value, true)}
                onCompositionEnd={(event) => onSearchChange(event.currentTarget.value, false)}
                placeholder="搜索任务、标签"
                aria-label="搜索任务、标签"
              />
            </label>
            <div className="desktop-task-toolbar__controls">
              <CustomSelect
                ariaLabel="任务状态筛选"
                value={filters.status}
                options={statusOptions}
                onChange={(value) => onFiltersChange({ ...filters, status: value })}
              />
              <CustomSelect
                ariaLabel="任务优先级筛选"
                value={filters.priority}
                options={priorityOptions}
                onChange={(value) => onFiltersChange({ ...filters, priority: value })}
              />
              <CustomSelect
                ariaLabel="任务排序"
                value={filters.sort}
                options={sortOptions}
                onChange={(value) => onFiltersChange({ ...filters, sort: value })}
              />
              {!showDetail && selectedTask ? (
                <button
                  ref={openDetailButtonRef}
                  className="desktop-task-workbench__open-detail"
                  type="button"
                  onClick={() => openDetail(selectedTask.id)}
                  aria-label="展开详情"
                  title="展开详情"
                >
                  <PanelRightOpen size={16} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </>
        }
        primaryAction={<TaskFormDialog onSubmitTask={onCreateTask} triggerLabel="新建任务" />}
      />

      <div
        className="desktop-task-workbench__main"
        ref={taskListRegionRef}
        tabIndex={-1}
        aria-busy={isLoading}
        inert={!isDocked && showDetail && selectedTask !== null}
      >
        {tasks.length ? (
          <DesktopTaskTable
            tasks={tasks}
            compact={!isDocked}
            emptyState={emptyState}
            selectedTaskId={showDetail ? (selectedTask?.id ?? null) : selectedTaskId}
            onSelectTask={openDetail}
            onOpenRelations={(id) => openDetail(id, true)}
            onPreviewTask={onPreviewTask}
            onUpdateStatus={onUpdateStatus}
            scrollPositionRef={taskListScrollTopRef}
            scrollBodyRef={tableBodyRef}
          />
        ) : isLoading ? (
          <DesktopTaskTableSkeleton />
        ) : hasLoadError || hasUnavailableTasks ? (
          <div />
        ) : (
          <DataEmptyState
            variant="table"
            title={emptyState.title}
            description={emptyState.description}
            action={
              counts?.all ? (
                <button type="button" onClick={onResetFilters}>
                  清除筛选
                </button>
              ) : null
            }
          />
        )}

        <footer className="desktop-task-workbench__footer">
          <TaskBackupActions
            onImportTasks={onImportTasks}
            onRestoreTasks={onRestoreTasks}
            onExportTasks={counts?.all ? handleExportTasks : undefined}
          />
          {onPageChange && resolvedTotalCount > pageSize ? (
            <TaskPagination
              page={page}
              pageSize={pageSize}
              total={resolvedTotalCount}
              hasNext={hasNext}
              disabled={isLoading}
              onPageChange={onPageChange}
            />
          ) : null}
        </footer>
      </div>

      {!isDocked && selectedTask && showDetail ? (
        <button
          className="desktop-task-workbench__backdrop"
          type="button"
          tabIndex={-1}
          aria-label="收起任务预览"
          onClick={closeDetail}
        />
      ) : null}

      {selectedTask && showDetail ? (
        <div
          className="desktop-task-workbench__detail"
          ref={detailRegionRef}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (
              event.key === "Escape" &&
              !event.defaultPrevented &&
              event.currentTarget.contains(event.target as Node)
            ) {
              event.preventDefault();
              closeDetail();
            }
          }}
        >
          {canLoadDetail ? (
            <TaskDetailPanel
              key={`${selectedTask?.id}:${relationsTarget?.id === selectedTask?.id ? relationsTarget?.requestId : "details"}`}
              task={detail.data ?? selectedTask}
              detailError={detail.error}
              onRetryDetail={() => void detail.reload()}
              initiallyOpenRelations={Boolean(relationsTarget && relationsTarget.id === selectedTask?.id)}
              onUpdateTask={onUpdateTask}
              onUpdateStatus={onUpdateStatus}
              onDeleteTask={onDeleteTask}
              onClose={closeDetail}
              listQuery={listQuery}
              onNavigateToTask={onNavigateToTask}
            />
          ) : (
            <TaskDetailPanelSkeleton />
          )}
        </div>
      ) : null}
    </section>
  );
}

function formatTaskDetailError(error: unknown) {
  return error instanceof Error ? error.message : "无法加载任务详情，请稍后再试。";
}

function getActiveCategory(filters: TaskFilters): CategoryTab {
  if (filters.status === "done") {
    return "done";
  }

  if (filters.due === "near" || filters.due === "today" || filters.due === "upcoming") {
    return "near";
  }

  if (filters.status === "active") {
    return "active";
  }

  return "all";
}

function TaskPagination({
  page,
  pageSize,
  total,
  hasNext,
  disabled,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  hasNext: boolean;
  disabled: boolean;
  onPageChange: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <nav className="task-pagination" aria-label="任务分页">
      <button type="button" disabled={disabled || page <= 1} onClick={() => onPageChange(page - 1)}>
        上一页
      </button>
      <span>
        第 {page} / {totalPages} 页
      </span>
      <button type="button" disabled={disabled || !hasNext} onClick={() => onPageChange(page + 1)}>
        下一页
      </button>
    </nav>
  );
}

const statusOptions = [
  { value: "all" as const, label: "状态", description: "全部状态" },
  { value: "active" as const, label: "未完成", description: "待办与进行中" },
  { value: "todo" as const, label: "待开始", description: "还没动手" },
  { value: "in_progress" as const, label: "进行中", description: "正在推进" },
  { value: "done" as const, label: "已完成", description: "已经完成" },
];

const priorityOptions = [
  { value: "all" as const, label: "优先级", description: "全部优先级" },
  { value: "high" as const, label: "高", description: "高优先级" },
  { value: "medium" as const, label: "中", description: "中优先级" },
  { value: "low" as const, label: "低", description: "低优先级" },
];

const sortOptions = [
  { value: "created_asc" as const, label: "创建顺序", description: "最早创建在前" },
  { value: "due_asc" as const, label: "截止时间", description: "快到期在前" },
  { value: "priority_desc" as const, label: "优先级", description: "重要任务在前" },
  { value: "updated_desc" as const, label: "最近更新", description: "最近更新在前" },
  { value: "created_desc" as const, label: "最新创建", description: "新建任务在前" },
];
