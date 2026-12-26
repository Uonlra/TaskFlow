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
import type { TaskPageResult } from "@/features/tasks/utils/task-list-query";
import type { TaskBranchTransferResult } from "@/features/tasks/domain/task-evolution-storage";
import type { TaskBackupRecord, TaskRestoreSummary } from "@/features/tasks/utils/task-backup";

/**
 * Task persistence boundary shared by the web API and desktop SQLite.
 */
export interface TaskRepository {
  listPage(filters: TaskFilters, page: number, options?: TaskPageRequestOptions): Promise<TaskPageResult>;
  exportAll(options?: TaskRequestOptions): Promise<Task[]>;
  list(options?: TaskRequestOptions): Promise<Task[]>;
  listByDueRange(query: TaskDueRangeQuery, options?: TaskRequestOptions): Promise<TaskDueRangeResult>;
  get(id: string, options?: TaskRequestOptions): Promise<Task | null>;
  create(input: TaskFormValues, options?: TaskCreateOptions): Promise<Task>;
  restoreBackups(tasks: TaskBackupRecord[], accountId?: string): Promise<TaskRestoreSummary>;
  update(id: string, input: TaskFormValues, options?: TaskRequestOptions): Promise<Task>;
  updateStatus(id: string, status: Task["status"], options?: TaskRequestOptions): Promise<Task>;
  executeEvolution(id: string, command: TaskEvolutionCommand, options?: TaskRequestOptions): Promise<Task>;
  transferBranch(
    id: string,
    command: TaskEvolutionCommand,
    options?: TaskRequestOptions,
  ): Promise<TaskBranchTransferResult>;
  delete(id: string, options?: TaskRequestOptions): Promise<void>;
}
