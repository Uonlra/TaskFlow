import { taskSchema, type TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { Task } from "@/features/tasks/types/task.types";
import { parseTaskEvolution, assertTaskEvolutionProjection } from "@/features/tasks/domain/task-evolution-storage";
import { parseTaskBackupRecords, type TaskBackupRecord } from "@/features/tasks/utils/task-backup";

const TASK_EXPORT_FORMAT = "taskflow-task-export";
const TASK_EXPORT_VERSION = 3;
const LEGACY_TASK_EXPORT_SOURCE = "U's Task";

type TaskExportPayload = {
  format: typeof TASK_EXPORT_FORMAT;
  version: 1 | 2 | 3;
  exportedAt: string;
  tasks: unknown[];
};

type LegacyTaskExportPayload = {
  format?: never;
  exportedAt: string;
  tasks: unknown[];
};

export class PartialTaskImportError extends Error {
  constructor(
    public readonly importedCount: number,
    public readonly totalCount: number,
    failedTaskTitle: string,
    cause: unknown,
  ) {
    const reason = cause instanceof Error ? cause.message : "请稍后重试。";
    super(
      `已导入 ${importedCount}/${totalCount} 项；第 ${importedCount + 1} 项“${failedTaskTitle}”失败：${reason} 请只重试未导入的任务，避免重复。`,
    );
    this.name = "PartialTaskImportError";
  }
}

export function createTaskExportPayload(tasks: Task[]): TaskExportPayload & { tasks: TaskBackupRecord[] } {
  for (const task of tasks) assertTaskEvolutionProjection(task);
  return {
    format: TASK_EXPORT_FORMAT,
    version: TASK_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    tasks: tasks.map((task) => ({
      id: task.id,
      createdAt: task.createdAt,
      completedAt: task.completedAt,
      title: task.title,
      description: task.description,
      status: task.status,
      priority: task.priority,
      tags: task.tags,
      dueDate: task.dueDate,
      plannedDate: task.plannedDate,
      ...(task.evolution ? { evolution: parseTaskEvolution(task.evolution, task.id) } : {}),
    })),
  };
}

export function parseTaskRestorePayload(input: unknown): TaskBackupRecord[] {
  if (isTaskExportPayload(input)) {
    if (input.version === TASK_EXPORT_VERSION) return parseTaskBackupRecords(input.tasks);
  } else if (isLegacyTaskExportPayload(input)) {
    if (!("version" in input)) return parseTaskBackupRecords(input.tasks);
  } else {
    throw new Error("请选择由 TaskFlow 导出的任务 JSON 文件。");
  }
  throw new Error("这份旧版备份缺少原始任务 ID 或时间，请使用「导入副本」。");
}

export function parseTaskImportPayload(input: unknown): TaskFormValues[] {
  const legacy = isLegacyTaskExportPayload(input);
  if (!legacy && !isTaskExportPayload(input)) {
    throw new Error("请选择由 TaskFlow 导出的任务 JSON 文件。");
  }

  if (!input.tasks.length) {
    throw new Error("导入文件中没有任务。");
  }

  const records = !legacy && input.version === TASK_EXPORT_VERSION ? parseTaskBackupRecords(input.tasks) : input.tasks;
  const tasks =
    legacy || input.version === TASK_EXPORT_VERSION
      ? records.map((raw) => {
          if (!raw || typeof raw !== "object") return raw;
          const task = raw as Record<string, unknown>;
          return {
            title: task.title,
            description: task.description,
            status: task.status,
            priority: task.priority,
            tags:
              Array.isArray(task.tags) && task.tags.every((tag) => typeof tag === "string")
                ? task.tags.join(", ")
                : task.tags,
            dueDate: task.dueDate ?? "",
            ...(task.plannedDate ? { plannedDate: task.plannedDate } : {}),
            ...(task.evolution
              ? { evolution: parseTaskEvolution(task.evolution, typeof task.id === "string" ? task.id : undefined) }
              : {}),
          };
        })
      : input.tasks;
  const parsedTasks = taskSchema.array().safeParse(tasks);
  if (!parsedTasks.success) {
    throw new Error("导入文件中的任务字段不符合要求。");
  }

  return parsedTasks.data.map((task) => {
    const restored = { ...task, ...(task.evolution ? { evolution: parseTaskEvolution(task.evolution) } : {}) };
    assertTaskEvolutionProjection(restored);
    return restored;
  });
}

function isLegacyTaskExportPayload(input: unknown): input is LegacyTaskExportPayload {
  if (!input || typeof input !== "object") return false;
  const payload = input as Record<string, unknown>;
  if (typeof payload.exportedAt !== "string" || !Array.isArray(payload.tasks)) return false;
  if ("source" in payload || "version" in payload || "format" in payload) {
    return payload.source === LEGACY_TASK_EXPORT_SOURCE && payload.version === 1 && !("format" in payload);
  }
  // The old mobile settings export saved raw Task records without a format or version.
  return (
    !Number.isNaN(Date.parse(payload.exportedAt)) &&
    payload.tasks.every(
      (task) => task && typeof task.id === "string" && typeof task.createdAt === "string" && Array.isArray(task.tags),
    )
  );
}

function isTaskExportPayload(input: unknown): input is TaskExportPayload {
  if (!input || typeof input !== "object") {
    return false;
  }

  const payload = input as Partial<TaskExportPayload>;
  return (
    payload.format === TASK_EXPORT_FORMAT &&
    (payload.version === 1 || payload.version === 2 || payload.version === TASK_EXPORT_VERSION) &&
    typeof payload.exportedAt === "string" &&
    Array.isArray(payload.tasks)
  );
}
