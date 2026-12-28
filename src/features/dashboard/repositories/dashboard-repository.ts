import {
  buildDashboardSummaryParams,
  type DashboardSummary,
  type DashboardSummaryQuery,
} from "@/features/dashboard/types/dashboard-query";
import { requestJson } from "@/shared/lib/api/client";
import type { TaskPageResult } from "@/features/tasks/utils/task-list-query";

export const dashboardRepository = {
  async getOrbitPage(page: number, limit: number, signal: AbortSignal) {
    const params = new URLSearchParams({
      status: "active",
      sort: "created_desc",
      page: String(page),
      limit: String(limit),
    });
    const payload = await requestJson<TaskPageResult>(`/api/tasks?${params}`, { signal, cache: "no-store" });
    if (
      !Array.isArray(payload?.tasks) ||
      payload.tasks.length > limit ||
      !Number.isInteger(payload.total) ||
      payload.total < 0 ||
      !Number.isInteger(payload.page) ||
      payload.page < 1 ||
      payload.page > Math.max(1, Math.ceil(payload.total / limit))
    ) {
      throw new Error("无法加载未完成任务。");
    }
    return payload;
  },
  async getSummary(query: DashboardSummaryQuery, options?: { signal?: AbortSignal }): Promise<DashboardSummary> {
    const payload = await requestJson<DashboardSummary>(
      `/api/dashboard/summary?${buildDashboardSummaryParams(query)}`,
      options,
    );
    if (!payload?.stats || typeof payload.hasAnyTasks !== "boolean") throw new Error("无法加载总览数据。");
    return payload;
  },
};
