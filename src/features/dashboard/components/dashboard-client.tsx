"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { MobileDashboardOverview } from "@/features/dashboard/components/mobile-dashboard-overview";
import { DashboardEmptyOrbit } from "@/features/dashboard/components/dashboard-empty-orbit";
import { positionOrbitPreview } from "@/features/dashboard/utils/orbit-preview";
import { DashboardV2Shell } from "@/features/dashboard/components/dashboard-v2-shell";
import type { DashboardPriorityFilters } from "@/features/dashboard/types/dashboard-query";
import { useDashboardSummary } from "@/features/dashboard/hooks/use-dashboard-summary";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import { useAuth } from "@/features/auth/providers/auth-provider";
import { useTaskStore } from "@/features/tasks/store/task-store";
import { TaskQuickViewDialog } from "@/features/tasks/components/task-quick-view-dialog";
import type { DashboardTaskPreview } from "@/features/tasks/utils/task-analytics";
import type { Task } from "@/features/tasks/types/task.types";
import { buildTasksHref } from "@/shared/lib/constants/query-params";
import { getTaskRepository } from "@/features/tasks/repositories/task-repository-selector";
import { isDesktopRuntime } from "@/shared/lib/desktop/bridge";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";
import { latestTask } from "@/features/tasks/utils/task-evolution-navigation";
import { useToast } from "@/shared/providers/toast-provider";

type DashboardRange = "today" | "week" | "all";

const rangeOptions: Array<{ value: DashboardRange; label: string }> = [
  { value: "today", label: "今天" },
  { value: "week", label: "本周" },
  { value: "all", label: "全部" },
];

const initialPriorityFilters: DashboardPriorityFilters = {
  status: "all",
  priority: "all",
  due: "",
};

type DashboardClientProps = {
  initialRange?: DashboardRange;
};

export function DashboardClient({ initialRange = "today" }: DashboardClientProps) {
  const { user, isLoading: isAuthLoading } = useAuth();
  const isDesktop = useDesktopRuntime();
  const { showToast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const range = parseDashboardRange(searchParams.get("range") ?? initialRange);
  const [priorityFilters, setPriorityFilters] = useState<DashboardPriorityFilters>(initialPriorityFilters);
  const createTaskAsync = useTaskStore((state) => state.createTaskAsync);
  const updateTask = useTaskStore((state) => state.updateTask);
  const updateTaskStatus = useTaskStore((state) => state.updateTaskStatus);
  const deleteTask = useTaskStore((state) => state.deleteTask);
  const executeEvolution = useTaskStore((state) => state.executeEvolution);
  const storeTasks = useTaskStore((state) => state.tasks);
  const hasWorkspaceTasks = useTaskStore(
    (state) => state.hasLoadedTasks && state.lastLoadedUserId === (user?.id ?? null),
  );
  const syncedTasks = !isAuthLoading && hasWorkspaceTasks ? storeTasks : [];
  const [preview, setPreview] = useState<{ userId?: string; task: Task } | null>(null);
  const previewTask =
    preview?.userId === user?.id && !isAuthLoading
      ? (latestTask(
          preview?.task,
          syncedTasks.find((task) => task.id === preview?.task.id),
        ) ?? null)
      : null;
  const setPreviewTask = (task: Task | null) => setPreview(task ? { userId: user?.id, task } : null);
  const loadPreview = useCallback(
    async (id: string) => {
      if (!user?.id && !isDesktopRuntime()) return useTaskStore.getState().tasks.find((task) => task.id === id) ?? null;
      return getTaskRepository(user?.id).get(id);
    },
    [user?.id],
  );
  const {
    stats,
    hasAnyTasks,
    hasPreviousData,
    isLoading: isSummaryLoading,
    error,
    reload: loadSummary,
  } = useDashboardSummary({ range, ...priorityFilters });
  const isAccountEmpty = !isAuthLoading && !isSummaryLoading && !hasAnyTasks && !error;
  const isRangeEmpty = !isSummaryLoading && !error && hasAnyTasks && stats.totalCount === 0;
  const rangeLabel = rangeOptions.find((item) => item.value === range)?.label ?? "今天";

  const handleRangeChange = (nextRange: DashboardRange) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("range", nextRange);

    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const handleStatusFilter = (filter: "active" | "in_progress" | "near") => {
    const href = filter === "near" ? buildTasksHref({ due: "near" }) : buildTasksHref({ status: filter });
    router.push(href);
  };

  const handleCreateTask = async (values: TaskFormValues) => {
    await createTaskAsync(values, user?.id);
  };

  const handlePreviewTask = (task: DashboardTaskPreview) => {
    const syncedTask = syncedTasks.find((item) => item.id === task.id);
    setPreviewTask(
      syncedTask ? { ...syncedTask, description: syncedTask.description || task.description } : toTaskPreview(task),
    );
  };

  const handlePreviewStatus = async (task: Task) => {
    await updateTaskStatus(task.id, task.status === "done" ? "todo" : "done", user?.id);
    setPreviewTask(null);
  };

  const handleToggleTask = async (task: DashboardTaskPreview) => {
    try {
      const knownTask = syncedTasks.find((item) => item.id === task.id);
      const currentTask = task.hasEvolution === undefined ? await loadPreview(task.id) : knownTask;
      if (currentTask === null) throw new Error("任务不存在或已删除。");
      if (currentTask?.evolution) {
        setPreviewTask(currentTask);
        return;
      }

      const nextStatus = task.status === "done" ? "todo" : "done";
      await updateTaskStatus(task.id, nextStatus, user?.id);
      showToast({ title: nextStatus === "done" ? "任务已完成" : "任务已标记为未完成", tone: "success" });
    } catch (error) {
      showToast({
        title: "未能更新任务状态",
        description: error instanceof Error ? error.message : "请稍后重试。",
        tone: "error",
      });
    }
  };

  const handlePreviewUpdate = async (task: Task, values: TaskFormValues) => {
    await updateTask(task.id, values, user?.id);

    const updatedTask = useTaskStore.getState().tasks.find((item) => item.id === task.id);
    setPreviewTask(updatedTask ?? null);
  };

  const handlePreviewDelete = async (task: Task) => {
    await deleteTask(task.id, user?.id);
    setPreviewTask(null);
  };

  return (
    <>
      {error ? (
        <section className="card-surface" style={{ borderRadius: 24, padding: 20 }}>
          <p style={{ margin: 0, color: "var(--danger)", lineHeight: 1.7 }}>{error}</p>
        </section>
      ) : null}
      <div className="dashboard-desktop-only">
        <DashboardV2Shell
          stats={stats}
          priorityTasks={stats.focusTasks}
          range={range}
          rangeLabel={rangeLabel}
          isLoading={isSummaryLoading}
          isEmpty={isRangeEmpty}
          error={error}
          onRetry={() => void loadSummary()}
          hasPreviousData={hasPreviousData}
          isAccountEmpty={isAccountEmpty}
          rangeOptions={rangeOptions}
          onRangeChange={handleRangeChange}
          priorityFilters={priorityFilters}
          onPriorityFiltersChange={setPriorityFilters}
          onCreateTask={handleCreateTask}
          onPreviewTask={handlePreviewTask}
          onToggleTask={handleToggleTask}
          onStatusFilter={handleStatusFilter}
        />
      </div>
      <div className="dashboard-mobile-only">
        <MobileDashboardOverview
          stats={stats}
          range={range}
          rangeLabel={rangeLabel}
          isLoading={isSummaryLoading}
          onRangeChange={handleRangeChange}
          onCreateTask={handleCreateTask}
          onPreviewTask={handlePreviewTask}
        />
      </div>
      {!isAuthLoading && (
        <DashboardEmptyOrbit
          key={`orbit-${user?.id ?? "guest"}`}
          tasks={syncedTasks}
          remoteUserId={!isDesktop && !hasWorkspaceTasks ? user?.id : undefined}
          hasAnyTasks={hasAnyTasks}
          onPreviewTask={handlePreviewTask}
          onCreateTask={handleCreateTask}
        />
      )}
      <TaskQuickViewDialog
        key={user?.id ?? "guest"}
        task={previewTask}
        overlayRef={positionOrbitPreview}
        onLoadTask={loadPreview}
        onExecuteEvolution={async (task, command) => {
          const saved = await executeEvolution(task.id, command, user?.id);
          setPreview((current) =>
            current && current.userId === user?.id && current.task.id === task.id
              ? { ...current, task: saved }
              : current,
          );
          return saved;
        }}
        onClose={() => setPreviewTask(null)}
        onUpdateTask={handlePreviewUpdate}
        onToggleComplete={handlePreviewStatus}
        onDelete={handlePreviewDelete}
      />
    </>
  );
}

function parseDashboardRange(value: string | null | undefined): DashboardRange {
  if (value === "week" || value === "all") {
    return value;
  }

  return "today";
}

function toTaskPreview(task: DashboardTaskPreview): Task {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    tags: task.tags,
    dueDate: task.dueDate,
    createdAt: task.createdAt,
  };
}
