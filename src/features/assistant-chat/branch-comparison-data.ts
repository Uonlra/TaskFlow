import { z } from "zod";
import { focusedTaskIdSchema } from "./task-focus";

export const comparisonPreviewSize = 3;
export const comparisonGroups = { progress: "最近进展", results: "提交成果", decisions: "采纳与撤回" } as const;
const groupSchema = z.object({
  count: z.number().int().nonnegative(),
  events: z
    .array(
      z.object({
        title: z.string(),
        detail: z.string(),
        occurredAt: z.iso.datetime({ offset: true }),
        reference: z.string().regex(/^\[\[task:\d+\]\]$/),
      }),
    )
    .max(comparisonPreviewSize),
});
const sideSchema = z.object({
  branchId: z.string().min(1).max(200),
  label: z.string(),
  totalEvents: z.number().int().nonnegative(),
  progress: groupSchema,
  results: groupSchema,
  decisions: groupSchema,
});
export const branchComparisonSchema = z.object({
  taskId: focusedTaskIdSchema,
  taskTitle: z.string().max(160),
  fromDate: z.iso.date().optional(),
  throughDate: z.iso.date().optional(),
  timeZone: z.string().max(100),
  branches: z.tuple([sideSchema, sideSchema]),
});
export type BranchComparison = z.infer<typeof branchComparisonSchema>;
