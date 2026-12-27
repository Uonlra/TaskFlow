import { GitBranch } from "lucide-react";
import { getTaskExplorationSummary } from "@/features/tasks/domain/task-evolution";
import type { TaskListItem } from "@/features/tasks/types/task.types";

export function TaskExplorationIndicator({ task, onOpen }: { task: TaskListItem; onOpen?: () => void }) {
  const state = task.evolution;
  const branchCount = state?.branches.length ?? 0;
  if (!branchCount && !task.hasEvolution) return null;
  const summary = state?.status !== "done" && state ? getTaskExplorationSummary(state) : null;
  const review = summary?.branchesNeedingReview;
  const pending = summary?.pendingResults;
  const label = branchCount ? `${branchCount} 个方案` : "任务演进";
  const content = (
    <>
      <GitBranch size={13} aria-hidden="true" />
      <span>{label}</span>
      {review ? (
        <span className="task-exploration-indicator__attention">待检查 {review}</span>
      ) : pending ? (
        <span className="task-exploration-indicator__attention">待采纳 {pending}</span>
      ) : null}
    </>
  );
  const title = `${label}${review ? `，${review} 个分支待检查` : pending ? `，${pending} 份结论含未采纳成果` : ""}`;
  return onOpen ? (
    <button
      type="button"
      className="task-exploration-indicator"
      aria-label={`查看「${task.title}」的探索关系`}
      title={title}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {content}
    </button>
  ) : (
    <span className="task-exploration-indicator" title={title}>
      {content}
    </span>
  );
}
