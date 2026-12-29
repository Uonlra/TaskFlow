import { z } from "zod";

import { plannedDateSchema } from "@/features/tasks/schemas/task-schema";
import { taskPrioritySchema } from "@/features/tasks/types/task-values";

export const taskDraftToolName = "propose_task_drafts";
export const taskDraftTitleLimit = 160;
export const taskDraftDescriptionLimit = 1200;
const taskDraftLimit = 5;

export const taskDraftFieldsSchema = z.object({
  title: z.string().trim().min(1, "请填写任务标题。").max(taskDraftTitleLimit),
  description: z.string().max(taskDraftDescriptionLimit),
  priority: taskPrioritySchema,
  plannedDate: plannedDateSchema.describe("计划在哪一天做，格式为 YYYY-MM-DD。没有安排时留空。"),
  dueDate: z.union([z.iso.date(), z.literal("")]).describe("最晚完成日期，格式为 YYYY-MM-DD。没有截止要求时留空。"),
});

export const taskDraftInputSchema = z.object({
  drafts: z.array(taskDraftFieldsSchema).min(1).max(taskDraftLimit),
});

const taskDraftSchema = taskDraftFieldsSchema.extend({ id: z.uuid() });
export const taskDraftResultSchema = z.object({
  drafts: z.array(taskDraftSchema).min(1).max(taskDraftLimit),
});
export type TaskDraft = z.infer<typeof taskDraftSchema>;
