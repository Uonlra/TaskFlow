import type { TaskRepository } from "@/features/tasks/repositories/task-repository";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { TaskEvolutionCommand } from "@/features/tasks/schemas/task-evolution-schema";
import type { Task } from "@/features/tasks/types/task.types";
import type {
  TaskDueRangeQuery,
  TaskDueRangeResult,
  TaskPageRequestOptions,
  TaskRequestOptions,
} from "@/features/tasks/types/task-query";
import type { TaskFilters } from "@/features/tasks/types/task-filters";
import { getTaskPage, type TaskPageResult } from "@/features/tasks/utils/task-list-query";
import { getTaskDueMeta } from "@/features/tasks/utils/task-deadline";
import { getDesktopBridge } from "@/shared/lib/desktop/bridge";
import type { TaskBranchTransferResult } from "@/features/tasks/domain/task-evolution-storage";
import type { TaskBackupRecord } from "@/features/tasks/utils/task-backup";

/**
 * Task repository backed by Electron's encrypted SQLite bridge.
 * The bridge is intentionally resolved for every operation so SSR and the
 * normal web app continue to use the remote repository.
 */
export class DesktopTaskRepository implements TaskRepository {
  async transferBranch(
    id: string,
    command: TaskEvolutionCommand,
    options?: TaskRequestOptions,
  ): Promise<TaskBranchTransferResult> {
    throwIfAborted(options?.signal);
    const bridge = requireBridge();
    if (!bridge.localTasks.transferBranch) throw new Error("请更新桌面应用后使用分支转出。");
    return bridge.localTasks.transferBranch({ accountId: await this.getAccountId(), taskId: id, command });
  }
  constructor(private readonly fallbackAccountId?: string) {}

  private async getAccountId() {
    const bridge = requireBridge();
    return bridge.workspace ? (await bridge.workspace.get()).accountId : (this.fallbackAccountId ?? "local:device");
  }

  async listPage(filters: TaskFilters, page: number, options?: TaskPageRequestOptions): Promise<TaskPageResult> {
    throwIfAborted(options?.signal);
    const tasks = await this.list(options);
    throwIfAborted(options?.signal);
    return getTaskPage(tasks, filters, page, options?.pageSize, options?.asOf);
  }

  async exportAll(options?: TaskRequestOptions): Promise<Task[]> {
    return this.list(options);
  }

  async list(options?: TaskRequestOptions): Promise<Task[]> {
    throwIfAborted(options?.signal);
    const bridge = requireBridge();
    const tasks = await bridge.localTasks.list({ accountId: await this.getAccountId() });
    throwIfAborted(options?.signal);
    return tasks.map(normalizeTask);
  }

  async importRemoteTasks(tasks: Task[], expectedAccountId?: string, watermark?: string) {
    const imported = await requireBridge().localTasks.upsert({
      accountId: expectedAccountId ?? (await this.getAccountId()),
      tasks,
      ...(watermark ? { watermark } : {}),
    });
    return imported.map(normalizeTask);
  }

  async restoreBackups(tasks: TaskBackupRecord[]) {
    const bridge = requireBridge();
    if (!bridge.localTasks.restoreBackups) throw new Error("请更新桌面应用后还原备份。");
    return bridge.localTasks.restoreBackups({ accountId: await this.getAccountId(), tasks });
  }

  async listByDueRange(query: TaskDueRangeQuery, options?: TaskRequestOptions): Promise<TaskDueRangeResult> {
    const tasks = await this.list(options);
    const from = parseDateBoundary(query.from, false);
    const to = parseDateBoundary(query.to, true);
    const rangedTasks = tasks.filter((task) => {
      if (query.calendarFrom && query.calendarTo) {
        const { calendarFrom, calendarTo } = query;
        return [task.plannedDate, task.dueDate?.slice(0, 10)].some(
          (day) => day && ((day >= query.from && day < query.to) || (day >= calendarFrom && day < calendarTo)),
        );
      }
      if (!task.dueDate) return false;
      const due = parseDateBoundary(task.dueDate, false);
      return due !== null && (!from || due >= from) && (!to || due <= to);
    });
    const attention = tasks.reduce(
      (result, task) => {
        if (task.status === "done") return result;
        const due = getTaskDueMeta(task);
        if (due.isOverdue) result.overdueCount += 1;
        if (due.isDueToday || due.isUpcoming) result.nearDueCount += 1;
        return result;
      },
      { overdueCount: 0, nearDueCount: 0 },
    );
    return { tasks: rangedTasks, hasAnyTasks: tasks.length > 0, attention };
  }

  async get(id: string, options?: TaskRequestOptions): Promise<Task | null> {
    throwIfAborted(options?.signal);
    const task = await requireBridge().localTasks.get({ accountId: await this.getAccountId(), taskId: id });
    throwIfAborted(options?.signal);
    return task ? normalizeTask(task) : null;
  }

  async create(input: TaskFormValues, options?: TaskRequestOptions): Promise<Task> {
    throwIfAborted(options?.signal);
    return normalizeTask(
      await requireBridge().localTasks.create({ accountId: await this.getAccountId(), task: input }),
    );
  }

  async update(id: string, input: TaskFormValues, options?: TaskRequestOptions): Promise<Task> {
    throwIfAborted(options?.signal);
    return normalizeTask(
      await requireBridge().localTasks.update({ accountId: await this.getAccountId(), taskId: id, task: input }),
    );
  }

  async updateStatus(id: string, status: Task["status"], options?: TaskRequestOptions): Promise<Task> {
    throwIfAborted(options?.signal);
    return normalizeTask(
      await requireBridge().localTasks.updateStatus({ accountId: await this.getAccountId(), taskId: id, status }),
    );
  }

  async delete(id: string, options?: TaskRequestOptions): Promise<void> {
    throwIfAborted(options?.signal);
    await requireBridge().localTasks.delete({ accountId: await this.getAccountId(), taskId: id });
  }

  async executeEvolution(id: string, command: TaskEvolutionCommand, options?: TaskRequestOptions): Promise<Task> {
    throwIfAborted(options?.signal);
    return normalizeTask(
      await requireBridge().localTasks.executeEvolution({ accountId: await this.getAccountId(), taskId: id, command }),
    );
  }
}

function requireBridge() {
  const bridge = getDesktopBridge();
  if (!bridge) throw new Error("桌面端本地任务服务不可用。");
  return bridge;
}

function normalizeTask(task: Task): Task {
  return { ...task, tags: task.tags ?? [] };
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("请求已取消。", "AbortError");
}

function parseDateBoundary(value: string, endOfDay: boolean) {
  const date = new Date(`${value}${value.length === 10 ? (endOfDay ? "T23:59:59.999" : "T00:00:00.000") : ""}`);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}
