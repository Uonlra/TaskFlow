import { ApiRequestError, requestJson } from "@/shared/lib/api/client";

import { assistantErrors, readAssistantErrorCode } from "./assistant-errors";
import type { FocusedAssistantTask, PlanningTask } from "./task-focus";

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

export function findPlanningTasks(accountId: string, search: string, offset: number, signal: AbortSignal) {
  return assistantRequest<{ tasks: Pick<PlanningTask, "id" | "title" | "status" | "dueDate">[]; hasMore: boolean }>(
    `tasks?${new URLSearchParams({ search, offset: String(offset) })}`,
    accountId,
    signal,
  );
}
