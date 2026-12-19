import { z } from "zod";

import { taskPrioritySchema, taskStatusSchema } from "@/features/tasks/types/task-values";
import type { Task } from "@/features/tasks/types/task.types";
import { formatTagsInput } from "@/features/tasks/utils/task-tags";
import { taskEvolutionSnapshotSchema } from "./task-evolution-snapshot-schema";

export const plannedDateSchema = z.union([z.iso.date(), z.literal("")]).optional();
export const taskTitleSchema = z.string().refine((value) => value.trim().length > 0, "标题至少需要 1 个字符。");

export const taskSchema = z.object({
  title: taskTitleSchema,
  description: z.string(),
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  tags: z.string().optional(),
  dueDate: z.string().optional(),
  plannedDate: plannedDateSchema,
  evolution: taskEvolutionSnapshotSchema.optional(),
});

// Only PATCH accepts an edit baseline. Creation, import and sync cannot supply one.
const editBaseSchema = taskSchema.omit({ evolution: true }).extend({ id: z.string().min(1) });
export const taskUpdateSchema = taskSchema.extend({ editBase: editBaseSchema.optional() });
export type TaskFormValues = z.infer<typeof taskUpdateSchema>;

export function taskEditValues(task: Task): TaskFormValues {
  const values = {
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    tags: formatTagsInput(task.tags),
    dueDate: task.dueDate ?? "",
    plannedDate: task.plannedDate ?? "",
  };
  return { ...values, editBase: { id: task.id, ...values } };
}
