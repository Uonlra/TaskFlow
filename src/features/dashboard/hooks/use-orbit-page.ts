"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { dashboardRepository } from "@/features/dashboard/repositories/dashboard-repository";
import { useTaskStore } from "@/features/tasks/store/task-store";
import type { Task } from "@/features/tasks/types/task.types";
import { toDashboardTaskPreview, type DashboardTaskPreview } from "@/features/tasks/utils/task-analytics";
import { useKeyedQuery } from "@/shared/hooks/use-keyed-query";

export type OrbitTask = Task | DashboardTaskPreview;

const formatError = () => "未能加载任务";

export function useOrbitPage(tasks: OrbitTask[], capacity: number, remoteUserId?: string, ready = true) {
  // An index, rather than a page number, keeps the same task in view on resize.
  const [{ offset, previousTotal }, setPosition] = useState({ offset: 0, previousTotal: 0 });
  const requested = Math.floor(offset / capacity) + 1;
  const active = useMemo(() => tasks.filter((task) => task.status !== "done"), [tasks]);
  const load = useCallback(
    (signal: AbortSignal) => dashboardRepository.getOrbitPage(requested, capacity, signal),
    [requested, capacity],
  );
  const { data, isLoading, error, reload } = useKeyedQuery({
    key: remoteUserId ? JSON.stringify([remoteUserId, requested, capacity]) : null,
    enabled: Boolean(remoteUserId) && ready,
    load,
    formatError,
  });

  // A restored web session may have a summary but no full task store.
  // The summary's five filtered items are not the workspace's active tasks.
  useEffect(() => {
    if (!remoteUserId || !ready) return;
    return useTaskStore.subscribe((current, previous) => {
      if (current.tasks !== previous.tasks) void reload();
    });
  }, [remoteUserId, ready, reload]);

  // Keep both directions available while loading a group or retrying it.
  // Only reuse the count, never cards from another page.
  const total = remoteUserId ? (data?.total ?? previousTotal) : active.length;
  const pages = Math.max(1, Math.ceil(total / capacity));
  const page = remoteUserId && data ? data.page : Math.min(pages, requested);
  const start = (page - 1) * capacity;
  const visible = useMemo(() => {
    const entries = remoteUserId ? (data?.tasks ?? []) : active.slice(start, start + capacity);
    return entries.map((task) => ("dueLabel" in task ? task : toDashboardTaskPreview(task)));
  }, [active, data, remoteUserId, start, capacity]);

  return {
    visible,
    total,
    hasTasks: remoteUserId ? Boolean(data?.categoryCounts?.all) : tasks.length > 0,
    page,
    pages,
    loading: isLoading && !data,
    error,
    reload,
    goTo: (next: number) =>
      setPosition({
        offset: (Math.max(1, Math.min(pages, next)) - 1) * capacity,
        previousTotal: total,
      }),
  };
}
