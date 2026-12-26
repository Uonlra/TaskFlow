import { z } from "zod";

import { taskPrioritySchema, taskStatusSchema } from "@/features/tasks/types/task-values";

export const appwriteTaskRowSchema = z.object({
  $id: z.string(),
  $createdAt: z.string(),
  $updatedAt: z.string(),
  syncClientUpdatedAt: z.string().nullable().optional(),
  deletedAt: z.string().nullable().optional(),
  evolutionJson: z.string().nullable().optional(),
  evolutionFence: z.boolean().nullable().optional(),
  title: z.string(),
  description: z.string(),
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  tags: z.array(z.string()).nullable().optional(),
  searchText: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  plannedDate: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
  taskName: z.string().nullable().optional(),
  taskId: z.number().nullable().optional(),
  assignedTo: z.string().nullable().optional(),
});

export const appwriteRowsListSchema = z.object({
  rows: z.array(appwriteTaskRowSchema),
  total: z.number().int().nonnegative().optional(),
});

export const appwriteTaskSearchRowSchema = appwriteTaskRowSchema.pick({
  $id: true,
  $createdAt: true,
  $updatedAt: true,
  title: true,
  taskName: true,
  description: true,
  status: true,
  priority: true,
  tags: true,
  dueDate: true,
});

export const appwriteTaskSummaryRowSchema = appwriteTaskSearchRowSchema.extend({
  plannedDate: appwriteTaskRowSchema.shape.plannedDate,
  completedAt: appwriteTaskRowSchema.shape.completedAt,
});

export type AppwriteTaskSummaryRow = z.infer<typeof appwriteTaskSummaryRowSchema>;

export type AppwriteTaskRow = z.infer<typeof appwriteTaskRowSchema>;

export type AppwriteRowsList = z.infer<typeof appwriteRowsListSchema>;
