import { z } from "zod";

import { taskEvolutionScopeSchema, type TaskEvolutionFilters } from "./task-evolution-filters";
import { focusedTaskIdSchema, type FocusedAssistantTask } from "./task-focus";

export const evolutionSummaryCardSchema = z.object({
  taskTitle: z.string().max(160),
  query: z.object({ taskId: focusedTaskIdSchema, scope: taskEvolutionScopeSchema.optional() }).optional(),
  line: z.string().max(180),
  fromDate: z.iso.date().optional(),
  throughDate: z.iso.date().optional(),
  timeZone: z.string().max(100),
  hasHistory: z.boolean(),
  totalEvents: z.number().int().nonnegative(),
  events: z
    .array(
      z.object({
        reference: z.string().regex(/^\[\[task:\d+\]\]$/),
        occurredAt: z.iso.datetime({ offset: true }),
        title: z.string(),
        detail: z.string().max(160),
        kind: z.enum(["mainline", "branch", "result", "adoption", "withdrawal"]),
        branch: z.string().optional(),
        adoptionStatus: z.enum(["已采纳", "已撤回"]).optional(),
      }),
    )
    .max(19),
});

export type EvolutionSummaryCardData = z.infer<typeof evolutionSummaryCardSchema>;

export function formatEvolutionRange({
  fromDate,
  throughDate,
}: Pick<TaskEvolutionFilters, "fromDate" | "throughDate">) {
  if (fromDate && throughDate) return `${fromDate} 至 ${throughDate}`;
  if (fromDate) return `自 ${fromDate} 起`;
  if (throughDate) return `截至 ${throughDate}`;
  return "不限日期";
}

export function evolutionDateFormatter(timeZone: string) {
  const format = { dateStyle: "medium", timeStyle: "short" } as const;
  try {
    return new Intl.DateTimeFormat("zh-CN", { ...format, timeZone });
  } catch {
    return new Intl.DateTimeFormat("zh-CN", { ...format, timeZone: "UTC" });
  }
}

export function restoreEvolutionFilters(card: EvolutionSummaryCardData, task: FocusedAssistantTask) {
  const { query, line, fromDate, throughDate } = card;
  const filters: TaskEvolutionFilters = { fromDate, throughDate };
  if (query) {
    // A missing branch requires a new selection before the range can be shared.
    const scope = query.scope;
    const needsScope = scope?.type === "branch" && !task.branches.some(({ id }) => id === scope.branchId);
    return { filters: { ...filters, scope: needsScope ? undefined : scope }, needsScope };
  }

  // Early cards stored only the displayed scope. Branch numbers follow creation order.
  if (line === "主线和所有分支" || line === "主线和分支") return { filters, needsScope: false };
  if (line === "仅主线") return { filters: { ...filters, scope: { type: "mainline" as const } }, needsScope: false };
  const branch = task.branches.find(({ title }, index) => line === `分支 ${index + 1} · ${title}`);
  return branch
    ? { filters: { ...filters, scope: { type: "branch" as const, branchId: branch.id } }, needsScope: false }
    : { filters, needsScope: true };
}
