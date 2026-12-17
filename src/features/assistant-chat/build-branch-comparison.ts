import type { TaskEvolution, TaskEvolutionEvent } from "@/features/tasks/types/task-evolution.types";
import { describeEvolutionEvent } from "@/features/tasks/utils/task-evolution-presentation";
import { comparisonPreviewSize, type BranchComparison } from "./branch-comparison-data";
import type { TaskEvolutionFilters } from "./task-evolution-filters";
import { matchingEvolutionEvents } from "./task-evolution-summary";

export function buildBranchComparison(
  evolution: TaskEvolution,
  taskTitle: string,
  branchIds: [string, string],
  { fromDate, throughDate }: TaskEvolutionFilters,
  timeZone: string,
  referenceFor: (id: string, label: string) => string,
): BranchComparison | undefined {
  function side(branchId: string) {
    const index = evolution.branches.findIndex(({ id }) => id === branchId);
    const branch = evolution.branches[index];
    if (!branch) return;
    const label = `分支 ${index + 1} · ${branch.title.slice(0, 160)}`;
    const events = matchingEvolutionEvents(
      evolution,
      { fromDate, throughDate, scope: { type: "branch", branchId } },
      timeZone,
    )
      .toReversed()
      .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
    const progress: TaskEvolutionEvent[] = [];
    const results: TaskEvolutionEvent[] = [];
    const decisions: TaskEvolutionEvent[] = [];
    for (const event of events) {
      if (event.kind === "submit_result") results.push(event);
      else if (event.kind === "adopt_result" || event.kind === "withdraw_adoption") decisions.push(event);
      else progress.push(event);
    }
    function preview(group: TaskEvolutionEvent[]) {
      return {
        count: group.length,
        events: group.slice(0, comparisonPreviewSize).map((event) => {
          const { label: title, detail, adoption } = describeEvolutionEvent(evolution, event);
          const action = event.command?.action;
          const withdrawn =
            action?.type === "withdraw_adoption"
              ? evolution.adoptions.find(({ id }) => id === action.adoptionId)
              : undefined;
          const points =
            (adoption ?? withdrawn)?.selectedPoints.map(({ text }) => text) ??
            (action?.type === "submit_result" ? action.points : []);
          const step =
            action?.type === "set_step_done" ? branch?.steps.find(({ id }) => id === action.stepId) : undefined;
          const change =
            action?.type === "set_step_done"
              ? [step?.title, action.done ? "已完成" : "恢复为未完成"].filter(Boolean).join(" · ")
              : detail;
          return {
            title,
            detail: [change.slice(0, 150), ...points.slice(0, 3).map((point) => point.slice(0, 60))]
              .filter(Boolean)
              .join(" · "),
            occurredAt: new Date(event.occurredAt).toISOString(),
            reference: referenceFor(event.id, `${title} · ${label}`),
          };
        }),
      };
    }
    return {
      branchId,
      label,
      totalEvents: events.length,
      progress: preview(progress),
      results: preview(results),
      decisions: preview(decisions),
    };
  }
  const left = side(branchIds[0]);
  const right = side(branchIds[1]);
  if (!left || !right) return;
  return { taskId: evolution.taskId, taskTitle, fromDate, throughDate, timeZone, branches: [left, right] };
}
