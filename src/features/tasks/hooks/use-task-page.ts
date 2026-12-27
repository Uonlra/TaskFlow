"use client";

import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useAuth } from "@/features/auth/providers/auth-provider";
import { getWorkspaceErrorMessage } from "@/features/auth/utils/workspace-state";
import { getTaskRepository } from "@/features/tasks/repositories/task-repository-selector";
import { useTaskStore } from "@/features/tasks/store/task-store";
import type { TaskFilters } from "@/features/tasks/types/task-filters";
import type { TaskPageInitialData } from "@/features/tasks/types/task.types";
import {
  buildTaskCategoryCounts,
  buildTaskPageParams,
  filterTaskList,
  getTaskListDay,
  paginateTaskList,
  parseTaskFiltersFromParams,
  type TaskPageResult,
} from "@/features/tasks/utils/task-list-query";
import { addTaskDays } from "@/features/tasks/utils/task-date-filters";
import { useKeyedQuery } from "@/shared/hooks/use-keyed-query";

type TaskPageOptions = {
  filters: TaskFilters;
  page: number;
  initialFilters: TaskFilters;
  initialData: TaskPageInitialData | null;
};

export function useTaskPage({ filters, page, initialFilters, initialData }: TaskPageOptions) {
  const isDesktop = useDesktopRuntime();
  const { user, isConfigured, isLoading: isAuthLoading } = useAuth();
  const localTasks = useTaskStore((state) => state.tasks);
  const localError = useTaskStore((state) => state.error);
  const localLoading = useTaskStore((state) => state.isLoading);
  const localHasLoaded = useTaskStore((state) => state.hasLoadedTasks);
  const localOwner = useTaskStore((state) => state.lastLoadedUserId);
  const isGuest = !isAuthLoading && (!user || isDesktop);
  const userId = user?.id ?? (isAuthLoading ? initialData?.userId : undefined);
  const asOf = useSyncExternalStore(
    subscribeToTaskListDay,
    getTaskListDay,
    () => initialData?.asOf ?? getTaskListDay(),
  );
  const hasLocalData = isGuest && (!isDesktop || (localHasLoaded && localOwner === (userId ?? null)));
  const params = buildTaskPageParams(filters, page, { asOf }).toString();
  const key = userId ? JSON.stringify([userId, params]) : null;
  // Depend on parameter values so unrelated renders do not restart an in-flight request.
  const load = useCallback(
    (signal: AbortSignal) => {
      const query = new URLSearchParams(params);
      return getTaskRepository(userId).listPage(
        // Use the same normalized filter parser as URL navigation.
        parseTaskFiltersFromParams(query),
        Number(query.get("page")),
        { signal, asOf: query.get("asOf") ?? undefined },
      );
    },
    [params, userId],
  );
  const remote = useKeyedQuery<TaskPageResult>({
    key,
    enabled: !isDesktop && !isAuthLoading && isConfigured && Boolean(userId),
    load,
    formatError,
    initial: initialData
      ? {
          key: JSON.stringify([
            initialData.userId,
            buildTaskPageParams(initialFilters, initialData.requestedPage ?? initialData.page, {
              asOf: initialData.asOf ?? asOf,
            }).toString(),
          ]),
          data: initialData,
        }
      : null,
  });
  const matchingLocalTasks = useMemo(
    () => (hasLocalData ? filterTaskList(localTasks, filters, asOf) : null),
    [hasLocalData, localTasks, filters, asOf],
  );
  const localCounts = useMemo(
    () => (hasLocalData ? buildTaskCategoryCounts(localTasks, asOf) : null),
    [hasLocalData, localTasks, asOf],
  );
  const guestData = matchingLocalTasks && localCounts ? paginateTaskList(matchingLocalTasks, localCounts, page) : null;
  const reloadLocal = useCallback(async () => {
    if (!isDesktop) return true;
    await useTaskStore.getState().syncTasks(userId);
    const state = useTaskStore.getState();
    return state.hasLoadedTasks && state.lastLoadedUserId === (userId ?? null) && !state.error;
  }, [isDesktop, userId]);
  const reconciled = useMemo(() => {
    if (!remote.data || !userId || localOwner !== userId) return { page: remote.data, refreshKey: null };
    const stored = new Map(localTasks.map((task) => [task.id, task]));
    const newer: [string, number][] = [];
    const tasks = remote.data.tasks.map((task) => {
      const saved = stored.get(task.id);
      const isNewer = task.hasEvolution
        ? Date.parse(saved?.updatedAt ?? "") > Date.parse(task.updatedAt ?? "")
        : (saved?.evolution?.revision ?? -1) > (task.evolution?.revision ?? -1);
      if (saved?.evolution && isNewer) {
        newer.push([task.id, saved.evolution.revision]);
        return saved;
      }
      return task;
    });
    return newer.length
      ? { page: { ...remote.data, tasks }, refreshKey: JSON.stringify([key, newer]) }
      : { page: remote.data, refreshKey: null };
  }, [remote.data, userId, localOwner, localTasks, key]);
  const refreshKey = reconciled.refreshKey;
  const reloadRemote = remote.reload;
  const snapshotKey = JSON.stringify(
    localTasks.map((task) => [
      task.id,
      task.updatedAt,
      task.evolution?.revision,
      task.title,
      task.status,
      task.priority,
      task.dueDate,
      task.plannedDate,
      task.tags,
    ]),
  );
  const observed = useRef({ scope: key, snapshotKey });
  const requested = useRef<string | null>(null);
  useEffect(() => {
    const changed = observed.current.scope === key && observed.current.snapshotKey !== snapshotKey;
    observed.current = { scope: key, snapshotKey };
    if (isGuest || !userId || localOwner !== userId || (!changed && !refreshKey)) return;
    // Transfers can create a task outside the currently visible page or filter.
    const requestKey = JSON.stringify([key, snapshotKey]);
    if (requested.current === requestKey) return;
    requested.current = requestKey;
    void reloadRemote();
  }, [key, snapshotKey, refreshKey, reloadRemote, isGuest, userId, localOwner]);
  return {
    pageData: isGuest ? guestData : reconciled.page,
    isLoading: isGuest
      ? isDesktop && (localLoading || (!hasLocalData && !localError))
      : (isAuthLoading && !remote.data) || remote.isLoading,
    error: isGuest ? (isDesktop ? localError : null) : remote.error,
    userId,
    isGuest,
    isAuthLoading,
    reload: isGuest ? reloadLocal : remote.reload,
  };
}

function subscribeToTaskListDay(onChange: () => void) {
  let timer: number;
  const update = () => {
    window.clearTimeout(timer);
    const now = new Date();
    timer = window.setTimeout(update, addTaskDays(now, 1).getTime() - now.getTime());
    onChange();
  };
  update();
  window.addEventListener("focus", update);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("focus", update);
  };
}

function formatError(error: unknown) {
  return getWorkspaceErrorMessage(error, "任务列表暂时无法加载，请稍后重试。");
}
