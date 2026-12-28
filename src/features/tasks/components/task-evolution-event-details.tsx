import type { TaskEvolution, TaskEvolutionEvent } from "@/features/tasks/types/task-evolution.types";
import { describeEvolutionEvent, explorationStatusLabels } from "@/features/tasks/utils/task-evolution-presentation";
import { TaskRelationLink } from "./task-relation-link";
import { transferredTaskHref } from "@/features/tasks/utils/task-transfer-navigation";
import { TaskOriginLink } from "./task-origin-link";

export function TaskEvolutionEventDetails({
  evolution,
  event,
  hasDecisionSummary = false,
}: {
  evolution: TaskEvolution;
  event: TaskEvolutionEvent;
  hasDecisionSummary?: boolean;
}) {
  const { branch, adoption, detail } = describeEvolutionEvent(evolution, event);
  const action = event.command?.action;
  const result = evolution.results.find((item) => item.id === event.id);
  const withdrawn =
    action?.type === "withdraw_adoption"
      ? evolution.adoptions.find((item) => item.id === action.adoptionId)
      : undefined;
  return (
    <div className="task-evolution-event-content">
      {branch && !hasDecisionSummary && action?.type !== "create_branch" ? <p>来源分支：{branch.title}</p> : null}
      {action?.type === "set_step_done" && <p>{detail}</p>}
      {action && "note" in action ? <p>{action.note}</p> : null}
      {action && "reason" in action && !(hasDecisionSummary && adoption) ? <p>原因：{action.reason}</p> : null}
      {action && "summary" in action ? <p>{action.summary}</p> : null}
      {action && "title" in action ? <p>{action.title}</p> : null}
      {action && "question" in action ? <p>验证问题：{action.question}</p> : null}
      {action?.type === "set_branch_status" ? <p>探索状态：{explorationStatusLabels[action.status]}</p> : null}
      {action?.type === "transfer_branch" && branch ? (
        <div>
          <p>独立目标：{action.goal.objective}</p>
          <p>完成标准：{action.goal.successCriteria}</p>
          {transferredTaskHref(evolution, branch) ? (
            <TaskRelationLink taskId={branch.transferredTaskId!} href={transferredTaskHref(evolution, branch)!}>
              打开独立任务 ↗
            </TaskRelationLink>
          ) : (
            <p className="task-evolution-muted">备份中的转出记录</p>
          )}
        </div>
      ) : null}
      {result ? (
        <ul>
          {result.points.map((point) => (
            <li key={point.id}>{point.text}</li>
          ))}
        </ul>
      ) : null}
      {adoption ? (
        <>
          <ul>
            {adoption.selectedPoints.map((point) => (
              <li key={point.id}>{point.text}</li>
            ))}
          </ul>
          <p className="task-evolution-muted">{adoption.withdrawnBy ? "已撤回" : "已采纳"}</p>
        </>
      ) : null}
      {withdrawn ? (
        <>
          <p>已撤回成果：</p>
          <ul>
            {withdrawn.selectedPoints.map((point) => (
              <li key={point.id}>{point.text}</li>
            ))}
          </ul>
        </>
      ) : null}
      {JSON.stringify(event.beforeGoal) !== JSON.stringify(event.afterGoal) ? (
        <div className="task-evolution-comparison">
          <div>
            <small>变更前</small>
            <p>{event.beforeGoal.objective}</p>
            <p>{event.beforeGoal.successCriteria || "尚未设置完成标准"}</p>
          </div>
          <div>
            <small>变更后</small>
            <p>{event.afterGoal.objective}</p>
            <p>{event.afterGoal.successCriteria || "尚未设置完成标准"}</p>
          </div>
        </div>
      ) : null}
      {event.kind === "baseline" ? (
        <>
          <TaskOriginLink evolution={evolution} />
          <p>{event.afterGoal.objective}</p>
          <p>{event.afterGoal.successCriteria || "尚未设置完成标准"}</p>
        </>
      ) : null}
    </div>
  );
}
