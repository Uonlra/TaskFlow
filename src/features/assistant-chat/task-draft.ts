import { z } from "zod";

import { taskPrioritySchema } from "@/features/tasks/types/task-values";

export const taskDraftToolName = "propose_task_drafts";
export const taskDraftTitleLimit = 160;
export const taskDraftDescriptionLimit = 1200;
const taskDraftLimit = 5;

export const taskDraftFieldsSchema = z.object({
  title: z.string().trim().min(1, "请填写任务标题。").max(taskDraftTitleLimit),
  description: z.string().max(taskDraftDescriptionLimit),
  priority: taskPrioritySchema,
  dueDate: z.union([z.iso.date(), z.literal("")]).describe("截止日期，格式为 YYYY-MM-DD。未确定时填空字符串。"),
});

export const taskDraftInputSchema = z.object({
  drafts: z.array(taskDraftFieldsSchema).min(1).max(taskDraftLimit),
});

const taskDraftSchema = taskDraftFieldsSchema.extend({ id: z.uuid() });
export const taskDraftResultSchema = z.object({
  drafts: z.array(taskDraftSchema).min(1).max(taskDraftLimit),
});
export type TaskDraft = z.infer<typeof taskDraftSchema>;
