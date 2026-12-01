import { taskSchema, type TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { Task } from "@/features/tasks/types/task.types";
import { parseTaskEvolution, assertTaskEvolutionProjection } from "@/features/tasks/domain/task-evolution-storage";

const TASK_EXPORT_FORMAT = "taskflow-task-export";
const TASK_EXPORT_VERSION = 1;
const LEGACY_TASK_EXPORT_SOURCE = "U's Task";

type TaskExportPayload = {
  format: typeof TASK_EXPORT_FORMAT;
  version: 1 | 2;
  exportedAt: string;
  tasks: TaskFormValues[];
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

export function createTaskExportPayload(tasks: Task[]): TaskExportPayload {
  for (const task of tasks) assertTaskEvolutionProjection(task);
  return {
    format: TASK_EXPORT_FORMAT,
    version: tasks.some((task) => task.evolution) ? 2 : TASK_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    tasks: tasks.map((task) => ({
      title: task.title,
      description: task.description,
      status: task.status,
      priority: task.priority,
      tags: task.tags.join(", "),
      dueDate: task.dueDate ?? "",
      ...(task.plannedDate ? { plannedDate: task.plannedDate } : {}),
      ...(task.evolution ? { evolution: parseTaskEvolution(task.evolution, task.id) } : {}),
    })),
  };
}

export function parseTaskImportPayload(input: unknown): TaskFormValues[] {
  const legacy = isLegacyTaskExportPayload(input);
  if (!legacy && !isTaskExportPayload(input)) {
    throw new Error("请选择由 TaskFlow 导出的任务 JSON 文件。");
  }

  if (!input.tasks.length) {
    throw new Error("导入文件中没有任务。");
  }

  const tasks = legacy
    ? input.tasks.map((raw) => {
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
    return (
      payload.source === LEGACY_TASK_EXPORT_SOURCE && payload.version === TASK_EXPORT_VERSION && !("format" in payload)
    );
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
    (payload.version === TASK_EXPORT_VERSION || payload.version === 2) &&
    typeof payload.exportedAt === "string" &&
    Array.isArray(payload.tasks)
  );
}
