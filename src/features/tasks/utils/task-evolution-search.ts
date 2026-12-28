import type { TaskEvolution } from "@/features/tasks/types/task-evolution.types";
import type { EvolutionGraphNode } from "./task-evolution-graph";
import { describeEvolutionEvent } from "./task-evolution-presentation";

// Index the text of each event, not the task's current goal or the latest result
// on a branch. Those can change after the event being searched for.
export function evolutionSearchEntries(evolution: TaskEvolution, nodes: EvolutionGraphNode[]) {
  const adoptions = new Map(evolution.adoptions.map((item) => [item.id, item]));
  return nodes
    .map((node, index) => {
      const { event } = node;
      const action = event.command?.action;
      const { label, detail, branch, adoption } = describeEvolutionEvent(evolution, event);
      const decision = action?.type === "withdraw_adoption" ? adoptions.get(action.adoptionId) : adoption;
      const goal =
        event.kind === "baseline" ||
        action?.type === "adjust_goal" ||
        action?.type === "transfer_branch" ||
        event.beforeGoal.objective !== event.afterGoal.objective ||
        event.beforeGoal.successCriteria !== event.afterGoal.successCriteria;
      const extra = [
        action && "question" in action && action.question,
        action && "reason" in action && action.reason,
        ...(action?.type === "submit_result" ? action.points : []),
        ...(decision?.selectedPoints.map((point) => point.text) ?? []),
        goal && event.afterGoal.objective,
        goal && event.afterGoal.successCriteria,
        action?.type === "transfer_branch" && action.goal.successCriteria,
        adoption?.withdrawnBy && "已撤回",
      ].filter((field): field is string => Boolean(field));
      return { node, index, title: detail || label, label, branch: branch?.title, extra };
    })
    .reverse();
}

export type EvolutionSearchEntry = ReturnType<typeof evolutionSearchEntries>[number];

export function findEvolutionEvents(entries: EvolutionSearchEntry[], query: string) {
  const keyword = query.trim();
  if (!keyword) return [];
  const pattern = new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  return entries.flatMap(({ node, index, title, label, branch, extra }) => {
    for (const field of [title, label, branch, node.main && "主线", ...extra]) {
      if (!field) continue;
      const match = pattern.exec(field);
      if (!match) continue;
      // An excerpt also makes matches deep in a long note or in a result point visible.
      const start = match.index > 12 ? match.index - 6 : 0;
      return [
        {
          node,
          index,
          title,
          before: (start > 0 ? "…" : "") + field.slice(start, match.index),
          hit: match[0],
          after: field.slice(match.index + match[0].length),
          inTitle: field === title,
          inMeta: field !== title && (field === label || field === branch || field === "主线"),
        },
      ];
    }
    return [];
  });
}

export type EvolutionMatch = ReturnType<typeof findEvolutionEvents>[number];
