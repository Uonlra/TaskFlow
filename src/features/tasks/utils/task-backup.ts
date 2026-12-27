import { z } from "zod";
import { assertTaskEvolutionProjection, parseTaskEvolution } from "@/features/tasks/domain/task-evolution-storage";
import { taskSchema } from "@/features/tasks/schemas/task-schema";
import { sameTaskContent } from "@/features/tasks/sync/task-sync-merge";
import type { Task } from "@/features/tasks/types/task.types";

const backupDate = z.iso.datetime({ offset: true });
const optionalDay = z
  .union([z.iso.date(), z.literal("")])
  .nullish()
  .transform((value) => value || undefined);
const backupTaskSchema = taskSchema.extend({
  id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/),
  tags: z.array(z.string()),
  createdAt: backupDate,
  completedAt: backupDate.nullish().transform((value) => value ?? undefined),
  dueDate: optionalDay,
  plannedDate: optionalDay,
});

export type TaskBackupRecord = Omit<Task, "updatedAt" | "deletedAt" | "syncClientUpdatedAt">;
export type TaskRestoreStatus = "restored" | "unchanged" | "conflict";
export type TaskRestoreSummary = Record<TaskRestoreStatus, number>;

export function createTaskRestoreSummary(): TaskRestoreSummary {
  return { restored: 0, unchanged: 0, conflict: 0 };
}

export function parseTaskBackupRecord(input: unknown): TaskBackupRecord {
  const result = backupTaskSchema.safeParse(input);
  if (!result.success) throw new Error("备份任务的 ID、时间或其他字段不符合要求。");
  const { evolution, ...task } = result.data;
  const record = { ...task, ...(evolution ? { evolution: parseTaskEvolution(evolution, task.id) } : {}) };
  assertTaskEvolutionProjection(record);
  return record;
}

export function parseTaskBackupRecords(input: unknown): TaskBackupRecord[] {
  if (!Array.isArray(input) || !input.length) throw new Error("备份文件中没有任务。");
  const tasks = input.map(parseTaskBackupRecord);
  if (new Set(tasks.map(({ id }) => id)).size !== tasks.length) throw new Error("备份中有重复的任务 ID。");
  return tasks;
}

export function sameTaskBackupContent(left: TaskBackupRecord, right: TaskBackupRecord) {
  return (
    Date.parse(left.createdAt) === Date.parse(right.createdAt) &&
    (left.completedAt === right.completedAt ||
      Boolean(
        left.completedAt && right.completedAt && Date.parse(left.completedAt) === Date.parse(right.completedAt),
      )) &&
    sameTaskContent({ ...left, deletedAt: undefined }, { ...right, deletedAt: undefined })
  );
}
