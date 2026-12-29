import { formatTaskDateParam } from "@/features/tasks/utils/task-date-filters";
import { ApiRequestError, requestJson } from "@/shared/lib/api/client";

import { assistantErrors, readAssistantErrorCode } from "./assistant-errors";
import type { FocusedAssistantTask, PlanningScope, TaskChoice } from "./task-focus";

export function assistantRequest<T>(path: string, accountId: string, signal?: AbortSignal) {
  return requestJson<T>(`/api/assistant-chat/${path}`, {
    headers: { "X-TaskFlow-Account-Id": accountId },
    signal: AbortSignal.any([AbortSignal.timeout(10_000), ...(signal ? [signal] : [])]),
    cache: "no-store",
  });
}

export function assistantRequestError(error: unknown) {
  const code = error instanceof ApiRequestError ? readAssistantErrorCode(error.code) : undefined;
  return assistantErrors[code ?? "connection_interrupted"];
}

export async function fetchFocus(accountId: string, id: string, signal?: AbortSignal) {
  const { task } = await assistantRequest<{ task: FocusedAssistantTask }>(
    `tasks?${new URLSearchParams({ id })}`,
    accountId,
    signal,
  );
  if (task.id !== id) throw new Error("任务标识不符。");
  return task;
}

export function findPlanningTasks(
  accountId: string,
  search: string,
  offset: number,
  signal: AbortSignal,
  scope?: PlanningScope,
) {
  const query = new URLSearchParams({ search, offset: String(offset) });
  if (scope) query.set("backlog", scope);
  if (scope === "today" || scope === "overdue") query.set("day", formatTaskDateParam(new Date()));
  return assistantRequest<{ tasks: TaskChoice[]; hasMore: boolean; total?: number }>(
    `tasks?${query}`,
    accountId,
    signal,
  );
}
