import type { Task } from "../types/task.types";
import { TASK_PRIORITIES, TASK_STATUSES } from "../types/task-values";
import type { SyncDownloadIssue } from "../types/task-sync.types";

export function hasSyncVersion(task: Task) {
  return typeof task.updatedAt === "string" && Number.isFinite(Date.parse(task.updatedAt));
}

export function isSyncTask(value: unknown): value is Task {
  if (!value || typeof value !== "object") return false;
  const task = value as Partial<Task>;
  return (
    typeof task.id === "string" &&
    task.id.length > 0 &&
    typeof task.title === "string" &&
    task.title.trim().length > 0 &&
    typeof task.description === "string" &&
    task.status !== undefined &&
    TASK_STATUSES.includes(task.status) &&
    task.priority !== undefined &&
    TASK_PRIORITIES.includes(task.priority) &&
    Array.isArray(task.tags) &&
    task.tags.every((tag) => typeof tag === "string") &&
    typeof task.createdAt === "string" &&
    Number.isFinite(Date.parse(task.createdAt)) &&
    (task.deletedAt === undefined ||
      (typeof task.deletedAt === "string" && Number.isFinite(Date.parse(task.deletedAt))))
  );
}

export function isSyncDownloadIssue(value: unknown): value is SyncDownloadIssue {
  if (!value || typeof value !== "object") return false;
  const issue = value as Partial<SyncDownloadIssue>;
  return (
    typeof issue.taskId === "string" &&
    issue.taskId.length > 0 &&
    (issue.reason === "invalid" || issue.reason === "too_large" || issue.reason === "unavailable")
  );
}
