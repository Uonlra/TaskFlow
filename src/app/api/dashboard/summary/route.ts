import { NextResponse, type NextRequest } from "next/server";

import { buildFocusTasks, buildDashboardStats } from "@/features/tasks/utils/task-analytics";
import type { DashboardAnalyticsRange } from "@/features/tasks/utils/task-analytics";
import type { Task, TaskPriority, TaskStatus } from "@/features/tasks/types/task.types";
import { TASK_PRIORITIES, TASK_STATUSES } from "@/features/tasks/types/task-values";
import { matchesTaskDueFilter } from "@/features/tasks/utils/task-deadline";
import { handleApiError } from "@/shared/lib/api/error";
import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { getAppwriteSessionSecret } from "@/shared/lib/appwrite/session";
import { getDashboardEvolutionFlags, listTasksForDashboard } from "@/shared/lib/appwrite/tasks";
import type { TaskDueFilter } from "@/shared/lib/constants/query-params";

export async function GET(request: NextRequest) {
  const sessionSecret = await getAppwriteSessionSecret();
  const auth = await getCurrentAuthEnvelope();

  if (!sessionSecret || !auth?.user) {
    return NextResponse.json({ message: "请先登录后再查看总览。" }, { status: 401 });
  }

  try {
    const searchParams = request.nextUrl.searchParams;
    const range = parseRange(searchParams.get("range"));
    const status = parseStatus(searchParams.get("status"));
    const priority = parsePriority(searchParams.get("priority"));
    const due = parseDue(searchParams.get("due"));
    const result = await listTasksForDashboard(sessionSecret, range, request);
    const focusCandidates = result.tasks.filter(
      (task) =>
        (status === "all" || task.status === status) &&
        (priority === "all" || task.priority === priority) &&
        (!due || matchesTaskDueFilter(task, due)),
    );

    const focusTasks = buildFocusTasks(focusCandidates, { includeCompleted: status === "done" });
    const stats = buildDashboardStats(mergeTasks(result.tasks, result.paceTasks), { range, focusTasks });
    const evolutionFlags = await getDashboardEvolutionFlags(
      sessionSecret,
      stats.focusTasks.map((task) => task.id),
      request,
    ).catch(() => new Map<string, boolean>());
    stats.focusTasks = stats.focusTasks.map((task) => ({ ...task, hasEvolution: evolutionFlags.get(task.id) }));

    return NextResponse.json({ stats, hasAnyTasks: result.hasAnyTasks });
  } catch (error) {
    return handleApiError(error, "无法加载总览数据，请稍后再试。");
  }
}

function mergeTasks(scopedTasks: Task[], paceTasks: Task[]) {
  const merged = new Map(scopedTasks.map((task) => [task.id, task]));

  paceTasks.forEach((task) => merged.set(task.id, task));

  return Array.from(merged.values());
}

function parseRange(value: string | null): DashboardAnalyticsRange {
  return value === "week" || value === "all" ? value : "today";
}

function parseStatus(value: string | null): TaskStatus | "all" {
  return parseEnum(value, TASK_STATUSES) ?? "all";
}

function parsePriority(value: string | null): TaskPriority | "all" {
  return parseEnum(value, TASK_PRIORITIES) ?? "all";
}

function parseDue(value: string | null): TaskDueFilter | "" {
  return value === "near" || value === "today" || value === "upcoming" || value === "overdue" ? value : "";
}

function parseEnum<const T extends readonly string[]>(value: string | null, values: T): T[number] | undefined {
  return value && (values as readonly string[]).includes(value) ? (value as T[number]) : undefined;
}
