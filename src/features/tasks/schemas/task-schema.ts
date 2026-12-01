import { z } from "zod";

import { taskPrioritySchema, taskStatusSchema } from "@/features/tasks/types/task-values";
import { taskEvolutionSnapshotSchema } from "./task-evolution-snapshot-schema";

export const plannedDateSchema = z.union([z.iso.date(), z.literal("")]).optional();

export const taskSchema = z.object({
  title: z.string().min(1, "标题至少需要 1 个字符。"),
  description: z.string(),
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  tags: z.string().optional(),
  dueDate: z.string().optional(),
  plannedDate: plannedDateSchema,
  evolution: taskEvolutionSnapshotSchema.optional(),
});

export type TaskFormValues = z.infer<typeof taskSchema>;
