import { z } from "zod";

import { taskPrioritySchema } from "@/features/tasks/types/task-values";

export const assistantAccountHeader = "X-TaskFlow-Assistant-Account";

const clarificationReasonSchema = z.enum(["multiple_tasks", "unsupported_action", "missing_task"]);

export const taskDraftResponseSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("draft"),
    draft: z.strictObject({
      title: z.string().trim().min(1),
      dueDate: z.iso.date().nullable(),
      priority: taskPrioritySchema,
    }),
    notices: z.array(z.string()),
  }),
  z.strictObject({
    kind: z.literal("clarify"),
    reason: clarificationReasonSchema,
  }),
]);

export type TaskDraftResponse = z.infer<typeof taskDraftResponseSchema>;

export const taskDraftExtractionSchema = z.strictObject({
  intent: z.enum(["create_one", ...clarificationReasonSchema.options]),
  title: z.string(),
  deadlineText: z.string().nullable(),
  priorityText: z.string().nullable(),
  plannedText: z.string().nullable(),
});

export type TaskDraftExtraction = z.infer<typeof taskDraftExtractionSchema>;

export function getTaskDraftExtractionJsonSchema() {
  const schema = z.toJSONSchema(taskDraftExtractionSchema, { target: "draft-7" });
  delete schema.$schema;
  return schema;
}
