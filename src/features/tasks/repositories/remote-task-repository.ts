import type { TaskRepository } from "@/features/tasks/repositories/task-repository";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { TaskEvolutionCommand } from "@/features/tasks/schemas/task-evolution-schema";
import type { Task } from "@/features/tasks/types/task.types";
import type {
  TaskCreateOptions,
  TaskDueRangeQuery,
  TaskDueRangeResult,
  TaskPageRequestOptions,
  TaskRequestOptions,
} from "@/features/tasks/types/task-query";
import type { TaskFilters } from "@/features/tasks/types/task-filters";
import { buildTaskPageParams, type TaskPageResult } from "@/features/tasks/utils/task-list-query";
import { apiFetch, requestJson as request, readJsonResponse as readResponse } from "@/shared/lib/api/client";
import type { TaskBranchTransferResult } from "@/features/tasks/domain/task-evolution-storage";
import {
  createTaskRestoreSummary,
  type TaskBackupRecord,
  type TaskRestoreStatus,
} from "@/features/tasks/utils/task-backup";

export class RemoteTaskRepository implements TaskRepository {
  transferBranch(
    id: string,
    command: TaskEvolutionCommand,
    options?: TaskRequestOptions,
  ): Promise<TaskBranchTransferResult> {
    return request(`${taskPath(id)}/transfer`, { method: "POST", body: command, ...options });
  }
  async listPage(filters: TaskFilters, page: number, options?: TaskPageRequestOptions): Promise<TaskPageResult> {
    const payload = await request<TaskPageResult>(`/api/tasks?${buildTaskPageParams(filters, page, options)}`, {
      cache: "no-store",
      signal: options?.signal,
    });
    if (!Array.isArray(payload?.tasks) || typeof payload.total !== "number") {
      throw new Error("无法加载任务列表。");
    }
    return payload;
  }

  async exportAll(options?: TaskRequestOptions): Promise<Task[]> {
    const payload = await request<{ tasks: Task[] }>("/api/tasks?export=1", options);
    if (!Array.isArray(payload?.tasks)) throw new Error("导出任务失败。");
    return payload.tasks;
  }

  async list(options?: TaskRequestOptions): Promise<Task[]> {
    const payload = await request<{ tasks: Task[] }>("/api/tasks", options);
    return payload.tasks ?? [];
  }

  async listByDueRange(query: TaskDueRangeQuery, options?: TaskRequestOptions): Promise<TaskDueRangeResult> {
    const params = new URLSearchParams(query);
    const payload = await request<TaskDueRangeResult>(`/api/tasks/range?${params.toString()}`, options);
    if (!Array.isArray(payload?.tasks)) throw new Error("无法加载日历任务。");
    return {
      tasks: payload.tasks,
      hasAnyTasks: Boolean(payload.hasAnyTasks),
      attention: payload.attention ?? { overdueCount: 0, nearDueCount: 0 },
    };
  }

  async get(id: string, options?: TaskRequestOptions): Promise<Task | null> {
    const response = await apiFetch(taskPath(id), { method: "GET", ...signalOptions(options) });

    if (response.status === 404) return null;

    const payload = await readResponse<{ task: Task }>(response);
    return payload.task;
  }

  async create(input: TaskFormValues, options?: TaskCreateOptions): Promise<Task> {
    const confirmation = options?.confirmation;
    let signal = options?.signal;
    if (confirmation) {
      const timeout = AbortSignal.timeout(15_000);
      signal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    }
    const payload = await request<{ task: Task }>("/api/tasks", {
      method: "POST",
      body: input,
      signal,
      headers: confirmation && {
        "Idempotency-Key": confirmation.idempotencyKey,
        "X-TaskFlow-Account-Id": confirmation.accountId,
      },
    });
    if (typeof payload?.task?.id !== "string" || !payload.task.id.trim()) {
      throw new Error("未收到任务编号，请核对保存结果。");
    }
    return payload.task;
  }

  async restoreBackups(tasks: TaskBackupRecord[], accountId?: string) {
    if (!accountId) throw new Error("请先登录后再还原备份。");
    const summary = createTaskRestoreSummary();
    for (const task of tasks) {
      const status = await this.restoreBackup(task, accountId);
      summary[status]++;
    }
    return summary;
  }

  async restoreBackup(task: TaskBackupRecord, accountId: string): Promise<TaskRestoreStatus> {
    const receipt = await request<{ accountId: string; taskId: string; status: TaskRestoreStatus }>(
      "/api/tasks/restore",
      {
        method: "POST",
        body: { accountId, task },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (
      receipt?.accountId !== accountId ||
      receipt.taskId !== task.id ||
      (receipt.status !== "restored" && receipt.status !== "unchanged" && receipt.status !== "conflict")
    ) {
      throw new Error("未收到匹配的还原结果。");
    }
    return receipt.status;
  }

  async migrateGuestTask(accountId: string, guestTaskId: string, task: TaskFormValues): Promise<void> {
    const receipt = await request<{ accountId: string; guestTaskId: string; taskId: string }>(
      "/api/tasks/guest-migration",
      { method: "POST", body: { accountId, guestTaskId, task }, signal: AbortSignal.timeout(15_000) },
    );
    if (
      receipt?.accountId !== accountId ||
      receipt.guestTaskId !== guestTaskId ||
      typeof receipt.taskId !== "string" ||
      !receipt.taskId.trim()
    ) {
      throw new Error("未收到匹配的迁移回执，访客任务仍保留。");
    }
  }

  async update(id: string, input: TaskFormValues, options?: TaskRequestOptions): Promise<Task> {
    const payload = await request<{ task: Task }>(taskPath(id), {
      method: "PATCH",
      body: input,
      ...options,
    });
    return payload.task;
  }

  async updateStatus(id: string, status: Task["status"], options?: TaskRequestOptions): Promise<Task> {
    const payload = await request<{ task: Task }>(taskPath(id), {
      method: "PATCH",
      body: { status },
      ...options,
    });
    return payload.task;
  }

  async delete(id: string, options?: TaskRequestOptions): Promise<void> {
    await request(taskPath(id), { method: "DELETE", ...options });
  }

  async executeEvolution(id: string, command: TaskEvolutionCommand, options?: TaskRequestOptions): Promise<Task> {
    const payload = await request<{ task: Task }>(`${taskPath(id)}/evolution`, {
      method: "POST",
      body: command,
      ...options,
    });
    return payload.task;
  }
}

export const remoteTaskRepository = new RemoteTaskRepository();

function taskPath(id: string) {
  return `/api/tasks/${encodeURIComponent(id)}`;
}

function signalOptions(options?: TaskRequestOptions) {
  return options?.signal ? { signal: options.signal } : {};
}
