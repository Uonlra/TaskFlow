import { z } from "zod";

export function isEvolutionDateRangeOrdered({ fromDate, throughDate }: { fromDate?: string; throughDate?: string }) {
  return !fromDate || !throughDate || fromDate <= throughDate;
}

export const taskEvolutionScopeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mainline") }),
  z.object({ type: z.literal("branch"), branchId: z.string().min(1).max(200) }),
]);

export const taskEvolutionFiltersSchema = z
  .object({
    scope: taskEvolutionScopeSchema.optional(),
    fromDate: z.iso.date().optional(),
    throughDate: z.iso.date().optional(),
  })
  .refine(isEvolutionDateRangeOrdered);

export type TaskEvolutionFilters = z.infer<typeof taskEvolutionFiltersSchema>;
