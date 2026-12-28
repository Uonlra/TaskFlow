import type { Task } from "./task.types";

export type TaskRequestOptions = {
  signal?: AbortSignal;
};

export type TaskPageRequestOptions = TaskRequestOptions & {
  asOf?: string;
  pageSize?: number;
};

export type TaskCreateOptions = TaskRequestOptions & {
  confirmation?: { idempotencyKey: string; accountId: string };
};

export type TaskDueRangeQuery = {
  from: string;
  to: string;
  calendarFrom?: string;
  calendarTo?: string;
};

export type TaskAttentionCounts = {
  overdueCount: number;
  nearDueCount: number;
};

export type TaskDueRangeResult = {
  tasks: Task[];
  hasAnyTasks: boolean;
  attention: TaskAttentionCounts;
};
