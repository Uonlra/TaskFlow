"use client";

import { TaskEditConflictError } from "@/features/tasks/domain/task-edit";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { DesktopTaskWorkbench } from "@/features/tasks/components/desktop-task-workbench";
import type { TaskFilters } from "@/features/tasks/types/task-filters";
import { MobileTaskListView } from "@/features/tasks/components/mobile-task-list-view";
import { TaskBackupActions } from "@/features/tasks/components/task-backup-actions";
import { TaskPageSkeleton } from "@/features/tasks/components/task-page-skeleton";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { Task, TaskPageInitialData } from "@/features/tasks/types/task.types";
import {
  rememberTaskListView,
  takeTaskListView,
  taskDetailFromListHref,
  taskListHref,
  type TaskListReturnView,
} from "@/features/tasks/utils/task-list-navigation";
import { hasActiveTaskDateRangeFilter, parseTaskDateParam } from "@/features/tasks/utils/task-date-filters";
import { DASHBOARD_RANGE_VALUES, TASK_QUERY_KEYS, type DashboardRangeValue } from "@/shared/lib/constants/query-params";
import { useTaskPage } from "@/features/tasks/hooks/use-task-page";
import { getTaskRepository } from "@/features/tasks/repositories/task-repository-selector";
import { exportWorkspaceTasks } from "@/features/tasks/utils/download-task-backup";
import { useToast } from "@/shared/providers/toast-provider";
import { useTaskStore } from "@/features/tasks/store/task-store";
import { PartialTaskImportError } from "@/features/tasks/utils/task-transfer";
import type { TaskBackupRecord } from "@/features/tasks/utils/task-backup";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";
import {
  DEFAULT_TASK_FILTERS,
  DEFAULT_TASK_PAGE_SIZE,
  parseTaskFiltersFromParams,
  parseTaskPageParam,
} from "@/features/tasks/utils/task-list-query";

type TaskListClientProps = {
  initialFilters?: TaskFilters;
  initialData?: TaskPageInitialData | null;
};

const SEARCH_DELAY_MS = 250;

export function TaskListClient({
  initialFilters: initialFiltersProp = DEFAULT_TASK_FILTERS,
  initialData = null,
}: TaskListClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const isDesktop = useDesktopRuntime();
  const tableBodyRef = useRef<HTMLDivElement>(null);
  const urlQuery = searchParams.toString();
  const [queryState, setQueryState] = useState(() => ({
    urlQuery,
    filters: initialFiltersProp,
    page: parseTaskPageParam(searchParams.get("page")),
  }));
  const [search, setSearch] = useState({ value: initialFiltersProp.query, isComposing: false });
  // Reconcile navigation before committing a render or starting a request for stale parameters.
  if (queryState.urlQuery !== urlQuery) {
    const nextFilters = parseTaskFiltersFromParams(searchParams);
    setQueryState({
      urlQuery,
      filters: nextFilters,
      page: parseTaskPageParam(searchParams.get("page")),
    });
    if (nextFilters.query !== queryState.filters.query) {
      setSearch({ value: nextFilters.query, isComposing: false });
    }
  }
  const { filters, page } = queryState;
  const createTaskAsync = useTaskStore((state) => state.createTaskAsync);
  const restoreBackups = useTaskStore((state) => state.restoreBackups);
  const updateTask = useTaskStore((state) => state.updateTask);
  const updateTaskStatus = useTaskStore((state) => state.updateTaskStatus);
  const deleteTask = useTaskStore((state) => state.deleteTask);
  const hasLoadedLocalTasks = useTaskStore((state) => state.hasLoadedTasks);

  const {
    pageData: visiblePageData,
    isLoading: visibleIsLoading,
    error: pageError,
    userId: activeUserId,
    isGuest: usesLocalTasks,
    isAuthLoading,
    reload: loadPage,
  } = useTaskPage({ filters, page, initialFilters: initialFiltersProp, initialData });
  const visibleTasks = visiblePageData?.tasks ?? [];
  const totalCount = visiblePageData?.total ?? 0;
  const pageCounts = visiblePageData?.categoryCounts;
  const [lastCounts, setLastCounts] = useState({ activeUserId, usesLocalTasks, counts: pageCounts });
  const sameWorkspace = lastCounts.activeUserId === activeUserId && lastCounts.usesLocalTasks === usesLocalTasks;
  if (!sameWorkspace || (pageCounts && pageCounts !== lastCounts.counts)) {
    setLastCounts({ activeUserId, usesLocalTasks, counts: pageCounts });
  }
  const categoryCounts = pageCounts ?? (sameWorkspace ? lastCounts.counts : undefined);
  const hasInitialLoadError = Boolean(pageError && !visiblePageData);
  const hasUnavailableTasks = Boolean(visiblePageData?.hasUnavailableTasks);
  const pageHasOnlyUnavailableTasks = hasUnavailableTasks && totalCount > 0 && !visibleTasks.length;
  const searchPending = search.value !== filters.query;
  const inputFilters = searchPending ? { ...filters, query: search.value } : filters;
  const isLoading = visibleIsLoading || (searchPending && !search.isComposing);
  const listHref = taskListHref(urlQuery);
  const workspace = JSON.stringify([isDesktop, activeUserId ?? null]);
  const loadTaskDetails = useCallback(
    async (taskId: string, signal: AbortSignal) => {
      const task = await getTaskRepository(activeUserId).get(taskId, { signal });
      if (!task) throw new Error("任务不存在或已删除。");
      return task;
    },
    [activeUserId],
  );
  const [restoredList, setRestoredList] = useState<{
    href: string;
    workspace: string;
    view: TaskListReturnView;
  } | null>(null);
  const returnView = restoredList?.href === listHref && restoredList.workspace === workspace ? restoredList.view : null;
  const canRestore = Boolean(
    visiblePageData && !isLoading && !isAuthLoading && (!usesLocalTasks || hasLoadedLocalTasks),
  );

  useEffect(() => {
    if (!canRestore) return;
    const frame = requestAnimationFrame(() => {
      const view = takeTaskListView(listHref, workspace);
      if (view) setRestoredList({ href: listHref, workspace, view });
    });
    return () => cancelAnimationFrame(frame);
  }, [canRestore, listHref, workspace]);

  useEffect(() => {
    if (!returnView?.pageScrollTop) return;
    // Wait until the navigation and the page's scroll reset have settled.
    const frame = requestAnimationFrame(() => window.scrollTo({ top: returnView.pageScrollTop, behavior: "instant" }));
    return () => cancelAnimationFrame(frame);
  }, [returnView]);

  const rememberTask = (task: Task) => {
    rememberTaskListView(listHref, workspace, {
      taskId: task.id,
      tableScrollTop: tableBodyRef.current?.scrollTop ?? 0,
      pageScrollTop: window.scrollY,
    });
  };

  const previewTask = (task: Task) => {
    rememberTask(task);
    router.push(taskDetailFromListHref(task.id, urlQuery));
  };

  const activeFilterLabels = useMemo(() => buildActiveFilterLabels(filters), [filters]);

  const refreshAfterWrite = async () => {
    // Desktop and browser guest writes already update the local store.
    if (!usesLocalTasks) await loadPage();
  };

  const applyFilters = useCallback(
    (nextFilters: TaskFilters) => {
      setRestoredList(null);
      setQueryState({ urlQuery, filters: nextFilters, page: 1 });
      const params = new URLSearchParams(urlQuery);

      syncParam(params, TASK_QUERY_KEYS.query, nextFilters.query, "");
      syncParam(params, TASK_QUERY_KEYS.tag, nextFilters.tag, "");
      syncParam(params, TASK_QUERY_KEYS.status, nextFilters.status, DEFAULT_TASK_FILTERS.status);
      syncParam(params, TASK_QUERY_KEYS.priority, nextFilters.priority, "all");
      syncParam(params, TASK_QUERY_KEYS.due, nextFilters.due, "");
      syncParam(params, TASK_QUERY_KEYS.risk, nextFilters.risk, "");
      syncParam(params, TASK_QUERY_KEYS.date, nextFilters.date, "");
      syncParam(params, TASK_QUERY_KEYS.range, nextFilters.range, "");
      syncParam(params, TASK_QUERY_KEYS.sort, nextFilters.sort, DEFAULT_TASK_FILTERS.sort);
      params.delete(TASK_QUERY_KEYS.page);

      const query = params.toString();
      if (query !== urlQuery) window.history.replaceState(null, "", query ? `${pathname}?${query}` : pathname);
    },
    [pathname, urlQuery],
  );

  useEffect(() => {
    if (!searchPending || search.isComposing) return;
    const timeout = window.setTimeout(() => applyFilters({ ...filters, query: search.value }), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timeout);
  }, [applyFilters, filters, search, searchPending]);

  const handleSearchChange = (value: string, isComposing?: boolean) => {
    setSearch((current) => ({ value, isComposing: isComposing ?? current.isComposing }));
  };

  const handleCreateTask = async (values: TaskFormValues) => {
    try {
      await createTaskAsync(values, activeUserId);
      await refreshAfterWrite();

      showToast({
        title: "任务已创建",
        description: `“${values.title}” 已经记下来了。`,
        tone: "success",
      });
    } catch (error) {
      showToast({
        title: "创建任务失败",
        description: error instanceof Error ? error.message : "请稍后再试。",
        tone: "error",
      });
      throw error;
    }
  };

  const handleImportTasks = async (importedTasks: TaskFormValues[]) => {
    let importedCount = 0;
    for (const task of importedTasks) {
      try {
        await createTaskAsync(task, activeUserId);
        importedCount += 1;
      } catch (error) {
        if (importedCount > 0) {
          await refreshAfterWrite();
          throw new PartialTaskImportError(importedCount, importedTasks.length, task.title, error);
        }
        throw error;
      }
    }

    if (importedCount > 0) await refreshAfterWrite();

    return importedCount;
  };

  const handleRestoreTasks = async (backups: TaskBackupRecord[]) => {
    try {
      return await restoreBackups(backups, activeUserId);
    } finally {
      await refreshAfterWrite();
    }
  };

  const handleUpdateTask = async (id: string, values: TaskFormValues) => {
    try {
      await updateTask(id, values, activeUserId);
      await refreshAfterWrite();
      showToast({
        title: "任务已更新",
        description: `“${values.title}” 已更新，改动存好了。`,
        tone: "success",
      });
    } catch (error) {
      if (error instanceof TaskEditConflictError) throw error;
      showToast({
        title: "更新失败",
        description: error instanceof Error ? error.message : "请稍后再试。",
        tone: "error",
      });
      throw error;
    }
  };

  const handleUpdateStatus = async (id: string, status: "todo" | "in_progress" | "done") => {
    try {
      await updateTaskStatus(id, status, activeUserId);
      await refreshAfterWrite();
      showToast({
        title: "状态已更新",
        description: `任务已切换为${status === "todo" ? "待开始" : status === "in_progress" ? "进行中" : "已完成"}。`,
        tone: "success",
      });
    } catch (error) {
      showToast({
        title: "状态更新失败",
        description: error instanceof Error ? error.message : "请稍后再试。",
        tone: "error",
      });
    }
  };

  const handleDeleteTask = async (id: string) => {
    try {
      await deleteTask(id, activeUserId);
      await refreshAfterWrite();
      showToast({
        title: "任务已删除",
        description: "这条任务已经从任务本里移除。",
        tone: "success",
      });
    } catch (error) {
      showToast({
        title: "删除失败",
        description: error instanceof Error ? error.message : "请稍后再试。",
        tone: "error",
      });
      throw error;
    }
  };

  const handleFiltersChange = (nextFilters: TaskFilters) => {
    setSearch({ value: nextFilters.query, isComposing: false });
    applyFilters(nextFilters);
  };

  const handleResetFilters = () => {
    handleFiltersChange({ ...DEFAULT_TASK_FILTERS, status: "all" });
  };

  const handlePageChange = (nextPage: number) => {
    setRestoredList(null);
    setQueryState((current) => ({ ...current, page: nextPage }));
    const params = new URLSearchParams(urlQuery);
    if (nextPage <= 1) params.delete(TASK_QUERY_KEYS.page);
    else params.set(TASK_QUERY_KEYS.page, String(nextPage));
    const query = params.toString();
    if (query !== urlQuery) window.history.replaceState(null, "", query ? `${pathname}?${query}` : pathname);
  };

  const handleExportTasks = async () => {
    try {
      await exportWorkspaceTasks(activeUserId);
    } catch (error) {
      showToast({
        title: "导出失败",
        description: error instanceof Error ? error.message : "无法导出任务，请稍后再试。",
        tone: "error",
      });
    }
  };

  if (isAuthLoading && !visiblePageData) return <TaskPageSkeleton />;

  return (
    <>
      {pageError ? (
        <TaskLoadError message={pageError} onRetry={() => void loadPage()} />
      ) : hasUnavailableTasks ? (
        <TaskLoadError
          title="部分任务无法显示"
          message="部分任务记录格式有误，你仍可筛选、翻页和操作其他任务。"
          onRetry={() => void loadPage()}
        />
      ) : null}
      <div className="tasks-mobile-only">
        <MobileTaskListView
          backupActions={
            <TaskBackupActions
              onImportTasks={handleImportTasks}
              onRestoreTasks={handleRestoreTasks}
              onExportTasks={(categoryCounts?.all ?? totalCount) > 0 ? handleExportTasks : undefined}
            />
          }
          tasks={visibleTasks}
          totalCount={totalCount}
          categoryCounts={categoryCounts}
          page={visiblePageData?.page ?? page}
          pageSize={visiblePageData?.pageSize ?? DEFAULT_TASK_PAGE_SIZE}
          hasNext={visiblePageData?.hasNext ?? false}
          filters={inputFilters}
          isLoading={isLoading}
          hasLoadError={hasInitialLoadError}
          hasUnavailableTasks={pageHasOnlyUnavailableTasks}
          onFiltersChange={handleFiltersChange}
          onSearchChange={handleSearchChange}
          onResetFilters={handleResetFilters}
          onPageChange={handlePageChange}
          onCreateTask={handleCreateTask}
          onUpdateStatus={handleUpdateStatus}
          listQuery={urlQuery}
          selectedTaskId={returnView?.taskId}
          onNavigateToTask={rememberTask}
          onPreviewTask={previewTask}
        />
      </div>
      <section className="tasks-toolbar tasks-desktop-only">
        {activeFilterLabels.length ? (
          <section className="task-url-filters card-surface" aria-label="当前筛选">
            <div className="task-url-filters__chips">
              {activeFilterLabels.map((label) => (
                <span key={label} className="task-url-filters__chip">
                  {label}
                </span>
              ))}
            </div>
            {totalCount > 0 ? (
              <button type="button" className="task-url-filters__clear" onClick={handleResetFilters}>
                清除筛选
              </button>
            ) : null}
          </section>
        ) : null}
        <DesktopTaskWorkbench
          tasks={visibleTasks}
          totalCount={totalCount}
          categoryCounts={categoryCounts}
          page={visiblePageData?.page ?? page}
          pageSize={visiblePageData?.pageSize ?? DEFAULT_TASK_PAGE_SIZE}
          hasNext={visiblePageData?.hasNext ?? false}
          filters={inputFilters}
          isLoading={isLoading}
          hasLoadError={hasInitialLoadError}
          hasUnavailableTasks={pageHasOnlyUnavailableTasks}
          onFiltersChange={handleFiltersChange}
          onSearchChange={handleSearchChange}
          onResetFilters={handleResetFilters}
          onPageChange={handlePageChange}
          onCreateTask={handleCreateTask}
          onImportTasks={handleImportTasks}
          onRestoreTasks={handleRestoreTasks}
          onUpdateTask={handleUpdateTask}
          onUpdateStatus={handleUpdateStatus}
          onDeleteTask={handleDeleteTask}
          listQuery={urlQuery}
          onNavigateToTask={rememberTask}
          loadTaskDetails={!usesLocalTasks && activeUserId && !isAuthLoading ? loadTaskDetails : undefined}
          detailScope={workspace}
          onPreviewTask={previewTask}
          tableBodyRef={tableBodyRef}
          returnView={returnView}
          onExportTasks={handleExportTasks}
        />
      </section>
    </>
  );
}

function TaskLoadError({
  title = "任务加载失败",
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <section className="notice-card notice-card--error task-load-error card-surface" role="alert">
      <div>
        <strong>{title}</strong>
        <p>{message}</p>
      </div>
      <button type="button" className="tesla-action tesla-action--secondary" onClick={onRetry}>
        重新加载
      </button>
    </section>
  );
}

function syncParam(params: URLSearchParams, key: string, value: string, fallbackValue: string) {
  if (!value || value === fallbackValue) {
    params.delete(key);
    return;
  }

  params.set(key, value);
}

function hasActiveDateRangeFilter(date: string, range: DashboardRangeValue | "") {
  return hasActiveTaskDateRangeFilter({ date: parseTaskDateParam(date), range });
}

function formatShortDate(value: string) {
  const [, month, date] = value.split("-");
  return `${month}/${date}`;
}

function buildActiveFilterLabels(filters: TaskFilters) {
  const labels: string[] = [];

  if (filters.query.trim()) {
    labels.push(`搜索：${filters.query.trim()}`);
  }

  if (filters.tag.trim()) {
    labels.push(`标签：${filters.tag.trim()}`);
  }

  if (filters.status !== DEFAULT_TASK_FILTERS.status && filters.status !== "all") {
    labels.push(statusFilterLabels[filters.status]);
  }

  if (filters.priority !== "all") {
    labels.push(priorityFilterLabels[filters.priority]);
  }

  if (filters.due && !hasActiveDateRangeFilter(filters.date, filters.range)) {
    labels.push(dueFilterLabels[filters.due]);
  }

  if (filters.risk) {
    labels.push(riskFilterLabels[filters.risk]);
  }

  if (filters.date && filters.range !== DASHBOARD_RANGE_VALUES.all) {
    labels.push(
      filters.range === DASHBOARD_RANGE_VALUES.week
        ? `本周：${formatShortDate(filters.date)}`
        : `日期：${filters.date}`,
    );
  } else if (filters.range === DASHBOARD_RANGE_VALUES.today) {
    labels.push("今天");
  } else if (filters.range === DASHBOARD_RANGE_VALUES.week) {
    labels.push("本周");
  } else if (filters.range === DASHBOARD_RANGE_VALUES.all) {
    labels.push("全部日期");
  }

  if (filters.sort !== DEFAULT_TASK_FILTERS.sort) {
    labels.push(sortFilterLabels[filters.sort]);
  }

  return labels;
}

const statusFilterLabels = {
  all: "全部状态",
  active: "未完成",
  todo: "待开始",
  in_progress: "进行中",
  done: "已完成",
} as const;

const priorityFilterLabels = {
  high: "高优先级",
  medium: "中优先级",
  low: "低优先级",
} as const;

const dueFilterLabels = {
  near: "临近截止",
  today: "今天到期",
  upcoming: "即将到期",
  overdue: "已逾期",
} as const;

const riskFilterLabels = {
  overdue: "已逾期",
  high: "高风险",
  medium: "中风险",
  low: "低风险",
} as const;

const sortFilterLabels = {
  created_asc: "创建顺序",
  created_desc: "最新创建",
  updated_desc: "最近更新",
  priority_desc: "优先级排序",
  due_asc: "截止时间",
} as const;
