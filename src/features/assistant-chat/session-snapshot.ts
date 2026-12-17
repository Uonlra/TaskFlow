import { z } from "zod";
import { branchComparisonSchema } from "./branch-comparison-data";

import { evolutionSummaryCardSchema } from "./evolution-summary-card-data";
import { taskDraftFieldsSchema, taskDraftResultSchema, taskDraftTitleLimit, taskDraftToolName } from "./task-draft";
import { assistantTaskReferenceSchema } from "./task-references";

export const draftToolPart = `tool-${taskDraftToolName}` as const;
export const messagePartSchema = z.union([
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("step-start") }),
  z.object({
    type: z.literal(draftToolPart),
    toolCallId: z.string(),
    state: z.literal("output-available"),
    input: z.unknown(),
    output: taskDraftResultSchema,
  }),
  z.object({
    type: z.literal(draftToolPart),
    toolCallId: z.string(),
    state: z.literal("output-error"),
    input: z.unknown(),
    errorText: z.string(),
  }),
]);
export const messageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(["user", "assistant"]),
  parts: z.array(messagePartSchema).min(1),
  metadata: z
    .object({
      taskReferences: z.array(assistantTaskReferenceSchema).optional(),
      evolutionSummary: evolutionSummaryCardSchema.optional(),
      branchComparison: branchComparisonSchema.optional(),
    })
    .optional(),
});

export const draftEditsSchema = taskDraftFieldsSchema.extend({ title: z.string().max(taskDraftTitleLimit) });
const draftStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("editing") }),
  z.object({ status: z.literal("saving") }),
  z.object({ status: z.literal("failed"), message: z.string(), existingTaskId: z.string().optional() }),
  z.object({ status: z.literal("saved"), taskId: z.string(), title: z.string() }),
  z.object({ status: z.literal("discarded") }),
]);
export const draftRecordSchema = z.object({ fields: draftEditsSchema, state: draftStateSchema });
export const sessionSnapshotSchema = z.object({
  messages: z.array(messageSchema),
  drafts: z.record(z.uuid(), draftRecordSchema),
});

export type DraftSaveState = z.infer<typeof draftStateSchema>;
export type AssistantSessionSnapshot = z.infer<typeof sessionSnapshotSchema>;

export const emptySessionSnapshot: AssistantSessionSnapshot = { messages: [], drafts: {} };
export const cloudSessionSchema = z.object({ revision: z.uuid(), snapshot: sessionSnapshotSchema });
export const sessionWriteSchema = cloudSessionSchema.extend({ baseRevision: z.uuid().nullable() });
