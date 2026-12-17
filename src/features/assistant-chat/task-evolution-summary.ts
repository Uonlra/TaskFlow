import { branchNeedsReview } from "@/features/tasks/domain/task-evolution";
import type { TaskEvolution, TaskEvolutionEvent } from "@/features/tasks/types/task-evolution.types";
import {
  describeEvolutionEvent,
  explorationStatusLabel,
  isMainlineEvolutionEvent,
} from "@/features/tasks/utils/task-evolution-presentation";

import type { EvolutionSummaryCardData } from "./evolution-summary-card-data";
import type { TaskEvolutionFilters } from "./task-evolution-filters";

const decisionKinds = new Set(["submit_result", "adopt_result", "withdraw_adoption", "review_branch"]);

export function matchingEvolutionEvents(evolution: TaskEvolution, filters: TaskEvolutionFilters, timeZone: string) {
  const { scope, fromDate, throughDate } = filters;
  const branchId = scope?.type === "branch" ? scope.branchId : undefined;
  const hasDateRange = Boolean(fromDate || throughDate);
  const dateFormatter = hasDateRange
    ? new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    : undefined;
  return evolution.events.filter((event) => {
    if (scope?.type === "mainline" && !isMainlineEvolutionEvent(event)) return false;
    if (branchId && event.branchId !== branchId) return false;
    if (!dateFormatter) return true;
    const parts = dateFormatter.formatToParts(new Date(event.occurredAt));
    const year = parts.find(({ type }) => type === "year")?.value.padStart(4, "0");
    const month = parts.find(({ type }) => type === "month")?.value;
    const day = parts.find(({ type }) => type === "day")?.value;
    const date = `${year}-${month}-${day}`;
    return (!fromDate || date >= fromDate) && (!throughDate || date <= throughDate);
  });
}

export function summarizeTaskEvolution(
  evolution: TaskEvolution,
  referenceForEvent: (eventId: string, label: string) => string,
  filters: TaskEvolutionFilters = {},
  timeZone = "UTC",
) {
  const { scope, fromDate, throughDate } = filters;
  const branchId = scope?.type === "branch" ? scope.branchId : undefined;
  const hasDateRange = Boolean(fromDate || throughDate);
  const includesCurrentGoal = !hasDateRange && scope?.type !== "branch";
  const matchingEvents = matchingEvolutionEvents(evolution, filters, timeZone);
  // Keep recent activity while retaining the latest mainline progress and decisions on busy branches.
  const mainline = matchingEvents.filter(({ branchId, kind }) => !branchId && kind !== "baseline").slice(-3);
  const decisions = matchingEvents.filter(({ kind }) => decisionKinds.has(kind)).slice(-4);
  const selected = new Set([...matchingEvents.slice(-12), ...mainline, ...decisions]);
  const recentBranchIds = new Set(matchingEvents.toReversed().flatMap(({ branchId }) => (branchId ? [branchId] : [])));
  const branchesById = new Map(evolution.branches.map((branch) => [branch.id, branch]));
  const branchNumbers = new Map(evolution.branches.map(({ id }, index) => [id, index + 1]));
  const branches = Array.from(recentBranchIds)
    .flatMap((id) => {
      const branch = branchesById.get(id);
      return branch ? [branch] : [];
    })
    .slice(0, 8)
    .map((branch) => {
      const identity = { branchNumber: branchNumbers.get(branch.id), title: branch.title.slice(0, 160) };
      if (hasDateRange || scope?.type === "mainline") return identity;
      const adoptions = evolution.adoptions.filter(({ branchId }) => branchId === branch.id);
      return {
        ...identity,
        question: branch.question.slice(0, 200),
        status: explorationStatusLabel(branch),
        needsReview: !branch.transferredTaskId && branchNeedsReview(evolution, branch),
        completedSteps: branch.steps.filter(({ done }) => done).length,
        totalSteps: branch.steps.length,
        totalResults: evolution.results.filter(({ branchId }) => branchId === branch.id).length,
        activeAdoptions: adoptions.filter(({ withdrawnBy }) => !withdrawnBy).length,
        withdrawnAdoptions: adoptions.filter(({ withdrawnBy }) => Boolean(withdrawnBy)).length,
      };
    });

  function summarizeEvent(event: TaskEvolutionEvent) {
    const { label, detail, branch, adoption } = describeEvolutionEvent(evolution, event);
    const action = event.command?.action;
    const result = event.kind === "submit_result" ? evolution.results.find(({ id }) => id === event.id) : undefined;
    const withdrawn =
      action?.type === "withdraw_adoption" ? evolution.adoptions.find(({ id }) => id === action.adoptionId) : undefined;
    const points = adoption?.selectedPoints ?? withdrawn?.selectedPoints ?? result?.points;
    const activePoints =
      result && !hasDateRange && scope?.type !== "mainline"
        ? new Set(
            evolution.adoptions
              .filter(({ resultId, withdrawnBy }) => resultId === result.id && !withdrawnBy)
              .flatMap(({ selectedPoints }) => selectedPoints.map(({ id }) => id)),
          ).size
        : undefined;
    const goalChanged =
      event.beforeGoal.objective !== event.afterGoal.objective ||
      event.beforeGoal.successCriteria !== event.afterGoal.successCriteria;
    const step = action?.type === "set_step_done" ? branch?.steps.find(({ id }) => id === action.stepId) : undefined;
    const adoptionStatus: "已撤回" | "已采纳" | undefined =
      adoption && !hasDateRange ? (adoption.withdrawnBy ? "已撤回" : "已采纳") : undefined;

    return {
      reference: referenceForEvent(event.id, branch ? `${label} · ${branch.title.slice(0, 100)}` : label),
      occurredAt: event.occurredAt,
      action: label,
      kind: event.kind,
      branchNumber: branch ? branchNumbers.get(branch.id) : undefined,
      branch: branch?.title.slice(0, 160),
      detail: detail.slice(0, 260),
      stepUpdate:
        action?.type === "set_step_done" ? { title: step?.title.slice(0, 160), done: action.done } : undefined,
      goalBefore: goalChanged ? event.beforeGoal.objective.slice(0, 200) : undefined,
      goalAfter: goalChanged ? event.afterGoal.objective.slice(0, 200) : undefined,
      points: points?.slice(0, 3).map(({ text }) => text.slice(0, 140)),
      totalPoints: points?.length,
      activeAdoptedPoints: activePoints,
      adoptionStatus,
    };
  }

  return {
    selectedRange:
      scope || hasDateRange
        ? {
            line:
              scope?.type === "mainline"
                ? "仅主线"
                : branchId
                  ? branchesById.get(branchId)?.title.slice(0, 160)
                  : "主线和所有分支",
            fromDate,
            throughDate,
            timeZone: hasDateRange ? timeZone : undefined,
            branchNumber: branchId ? branchNumbers.get(branchId) : undefined,
          }
        : undefined,
    revision: evolution.revision,
    goal: includesCurrentGoal ? evolution.goal.objective.slice(0, 240) : undefined,
    successCriteria: includesCurrentGoal ? evolution.goal.successCriteria.slice(0, 240) : undefined,
    totalEvents: matchingEvents.length,
    totalBranches: scope || hasDateRange ? recentBranchIds.size : evolution.branches.length,
    branches,
    events: matchingEvents.filter((event) => selected.has(event)).map(summarizeEvent),
  };
}

export function buildEvolutionSummaryCard(
  taskId: string,
  taskTitle: string,
  summary: ReturnType<typeof summarizeTaskEvolution> | null,
  filters: TaskEvolutionFilters | undefined,
  timeZone: string,
): EvolutionSummaryCardData {
  const range = summary?.selectedRange;
  const line = range?.line ?? (filters?.scope?.type === "mainline" ? "仅主线" : "主线和所有分支");
  return {
    taskTitle,
    query: { taskId, scope: filters?.scope },
    line: range?.branchNumber ? `分支 ${range.branchNumber} · ${line}` : line,
    fromDate: filters?.fromDate,
    throughDate: filters?.throughDate,
    timeZone,
    hasHistory: summary !== null,
    totalEvents: summary?.totalEvents ?? 0,
    events:
      summary?.events.map((event) => {
        const { action, adoptionStatus, branch, branchNumber, detail, kind, occurredAt, reference, stepUpdate } = event;
        const eventKind =
          kind === "adopt_result"
            ? "adoption"
            : kind === "withdraw_adoption"
              ? "withdrawal"
              : kind === "submit_result"
                ? "result"
                : branch
                  ? "branch"
                  : "mainline";
        const eventDetail = stepUpdate
          ? [stepUpdate.title, stepUpdate.done ? "已完成" : "恢复为未完成"].filter(Boolean).join(" · ")
          : detail;
        return {
          reference,
          occurredAt: new Date(occurredAt).toISOString(),
          title: action,
          detail: eventDetail.slice(0, 160),
          kind: eventKind,
          branch: branch ? `分支 ${branchNumber} · ${branch}` : undefined,
          adoptionStatus,
        };
      }) ?? [],
  };
}
