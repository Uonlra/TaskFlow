"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  CheckCheck,
  CircleCheck,
  CircleDashed,
  Columns3,
  GitBranch,
  GitBranchPlus,
  GitCommitHorizontal,
  GitMerge,
  NotebookPen,
  PencilLine,
  RefreshCcw,
  Send,
  Target,
  X,
} from "lucide-react";
import { branchNeedsReview, getTaskExplorationSummary } from "@/features/tasks/domain/task-evolution";
import type { TaskEvolutionCommand } from "@/features/tasks/schemas/task-evolution-schema";
import type { Task } from "@/features/tasks/types/task.types";
import { formatDateTime, TaskDetailActivity } from "./task-detail-sections";
import { TaskEvolutionGraph, type TaskEvolutionGraphHandle } from "./task-evolution-graph";
import { TaskEvolutionActionForm, type EvolutionFormIntent } from "./task-evolution-action-form";
import type { TaskEvolutionTarget } from "@/features/tasks/utils/task-evolution-navigation";
import { TaskExplorationComparison } from "./task-exploration-comparison";
import { TaskOriginLink } from "./task-origin-link";
import { transferredTaskHref } from "@/features/tasks/utils/task-transfer-navigation";
import { TaskRelationLink } from "./task-relation-link";
import { evolutionBranchColor, explorationStatusLabel } from "@/features/tasks/utils/task-evolution-presentation";

export function TaskExplorationWorkspace({
  task,
  onExecute,
  onReload,
  initialTarget,
}: {
  task: Task;
  onExecute: (command: TaskEvolutionCommand) => Promise<Task>;
  onReload?: () => Promise<void>;
  initialTarget?: TaskEvolutionTarget;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(initialTarget?.branchId ?? null);
  const [previewBranch, setPreviewBranch] = useState<string>();
  const [form, setForm] = useState<{ key: string; intent: EvolutionFormIntent } | null>(() => {
    const intent = targetIntent(task, initialTarget);
    return intent ? { key: "initial", intent } : null;
  });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const graphRef = useRef<TaskEvolutionGraphHandle>(null);
  const branchList = useRef<HTMLElement>(null);
  const comparisonButtonRef = useRef<HTMLButtonElement>(null);
  const formReturnRef = useRef<HTMLElement | null>(null);
  const [comparisonSelection, setComparisonSelection] = useState<string[] | null>(null);
  const [comparedIds, setComparedIds] = useState<string[] | null>(null);
  const state = task.evolution;
  const branches = state?.branches ?? [];
  const branch = branches.find((item) => item.id === selectedId) ?? branches.at(-1);
  // Pan only the chooser. Focusing a branch must not pull the whole page away from the graph.
  useLayoutEffect(() => {
    const list = branchList.current;
    const selected = list?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!list || !selected || comparisonSelection) return;
    const viewport = list.getBoundingClientRect();
    const item = selected.getBoundingClientRect();
    if (item.top < viewport.top) list.scrollTop += item.top - viewport.top;
    else if (item.bottom > viewport.bottom) list.scrollTop += item.bottom - viewport.bottom;
    if (item.left < viewport.left) list.scrollLeft += item.left - viewport.left;
    else if (item.right > viewport.right) list.scrollLeft += item.right - viewport.right;
  }, [branch?.id, form, comparisonSelection]);
  const summary = state ? getTaskExplorationSummary(state) : null;
  const needsReview = Boolean(state && branch && !branch.transferredTaskId && branchNeedsReview(state, branch));
  const done = task.status === "done";
  const editable = !done && !needsReview && (branch?.status === "planned" || branch?.status === "exploring");
  const results =
    state?.results
      .filter((item) => item.branchId === branch?.id)
      .slice()
      .reverse() ?? [];
  const open = (intent: EvolutionFormIntent) => {
    setPreviewBranch(undefined);
    formReturnRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setForm({ key: crypto.randomUUID(), intent });
  };
  const completionBlock = !state?.goal.successCriteria.trim()
    ? "请先设置完成标准"
    : summary?.activeBranches
      ? "请先结束或搁置仍在进行的探索"
      : undefined;
  const branchStyle = (index: number) => ({ "--branch-color": evolutionBranchColor(index) }) as CSSProperties;
  const closeForm = () => {
    setForm(null);
    requestAnimationFrame(() => {
      const target = formReturnRef.current;
      if (target?.isConnected && !(target instanceof HTMLButtonElement && target.disabled)) target.focus();
      else headingRef.current?.focus();
    });
  };
  const closeComparison = () => {
    setComparedIds(null);
    setComparisonSelection(null);
    requestAnimationFrame(() => comparisonButtonRef.current?.focus());
  };
  const selectForComparison = (id: string, checked: boolean) => {
    setComparisonSelection((ids) => {
      if (!ids) return ids;
      if (!checked) return ids.filter((item) => item !== id);
      return ids.includes(id) || ids.length >= 3 ? ids : [...ids, id];
    });
  };

  return (
    <div className="task-evolution-workspace">
      <div className="task-evolution-main">
        <div hidden={Boolean(comparedIds)}>
          {state ? (
            <TaskEvolutionGraph
              ref={graphRef}
              onFocusBranch={comparisonSelection ? undefined : setSelectedId}
              evolution={state}
              previewBranchId={form || comparedIds ? undefined : previewBranch}
              hidden={Boolean(comparedIds)}
              initialEventId={!initialTarget?.action ? initialTarget?.eventId : undefined}
              actionsDisabled={Boolean(form)}
              onSelectBranch={(branchId) => {
                setSelectedId(branchId);
                requestAnimationFrame(() => {
                  headingRef.current?.focus();
                  headingRef.current?.scrollIntoView({ block: "start" });
                });
              }}
              onWithdraw={(adoptionId) => open({ type: "withdraw_adoption", adoptionId })}
            />
          ) : (
            <TaskDetailActivity task={task} />
          )}
        </div>
        {state && comparedIds ? (
          <TaskExplorationComparison
            evolution={state}
            branchIds={comparedIds}
            actionsDisabled={Boolean(form)}
            onOpen={(intent) => {
              if ("branchId" in intent && intent.branchId) setSelectedId(intent.branchId);
              open(intent);
            }}
            onClose={closeComparison}
          />
        ) : null}
      </div>
      <section className="task-exploration" aria-label="目标与探索" data-lenis-prevent-wheel="true">
        <div hidden={Boolean(form)}>
          <header className="task-exploration-heading">
            <h2 ref={headingRef} tabIndex={-1}>
              <Target size={18} aria-hidden="true" />
              目标与探索
            </h2>
            {!done ? (
              <button
                className="task-exploration-accept"
                type="button"
                disabled={Boolean(completionBlock)}
                title={completionBlock}
                onClick={() => open({ type: "complete" })}
              >
                <CheckCheck size={15} aria-hidden="true" />
                验收完成
              </button>
            ) : (
              <button type="button" onClick={() => open({ type: "reopen" })}>
                <RefreshCcw size={14} aria-hidden="true" /> 重新打开任务
              </button>
            )}
          </header>
          <TaskOriginLink evolution={state} />
          {task.description ? <p className="task-exploration-description">{task.description}</p> : null}
          <div className="task-exploration-goal">
            <div>
              <span>完成标准{!state?.goal.successCriteria && <small> · 未设置</small>}</span>
              {!done && (
                <button type="button" onClick={() => open({ type: "adjust_goal" })}>
                  <PencilLine size={13} aria-hidden="true" />
                  调整目标
                </button>
              )}
            </div>
            {state?.goal.successCriteria ? <p>{state.goal.successCriteria}</p> : null}
          </div>
          {!done && (
            <div className="task-evolution-actions task-exploration-actions">
              <button type="button" className="task-evolution-primary" onClick={() => open({ type: "create_branch" })}>
                <GitBranchPlus size={16} aria-hidden="true" />
                创建探索分支
              </button>
              <button type="button" onClick={() => open({ type: "record_progress" })}>
                <GitCommitHorizontal size={16} aria-hidden="true" />
                记录主线进展
              </button>
            </div>
          )}
        </div>
        {form ? (
          <TaskEvolutionActionForm
            key={form.key}
            task={task}
            intent={form.intent}
            onExecute={onExecute}
            onReload={onReload}
            onCancel={closeForm}
            onSuccess={(saved) => {
              if (form.intent.type === "create_branch") {
                setSelectedId(saved.evolution?.branches.at(-1)?.id ?? null);
                graphRef.current?.focusBranch(null);
              }
              closeForm();
            }}
          />
        ) : null}
        {branches.length && branch ? (
          <div hidden={Boolean(form)} className="task-exploration-layout">
            <div className="task-exploration-branch-head">
              <h3>
                <GitBranch size={16} aria-hidden="true" />
                探索分支 <span>{branches.length}</span>
                {!done && summary?.pendingResults ? <small>待采纳 {summary.pendingResults}</small> : null}
              </h3>
              {branches.length > 1 ? (
                <button
                  ref={comparisonButtonRef}
                  type="button"
                  className="task-exploration-compare-toggle"
                  aria-pressed={Boolean(comparisonSelection)}
                  onClick={() => {
                    if (comparisonSelection) closeComparison();
                    else setComparisonSelection([branch.id]);
                  }}
                >
                  <Columns3 size={14} aria-hidden="true" />
                  {comparisonSelection ? "结束对比" : "比较方案"}
                </button>
              ) : null}
            </div>
            {branches.length > 1 && (
              <nav ref={branchList} aria-label="探索分支" className="task-exploration-branches">
                {branches.map((item, index) => (
                  <div className="task-exploration-branch-choice" key={item.id}>
                    {comparisonSelection ? (
                      <input
                        type="checkbox"
                        aria-label={`对比 ${item.title}`}
                        checked={comparisonSelection.includes(item.id)}
                        disabled={comparisonSelection.length >= 3 && !comparisonSelection.includes(item.id)}
                        onChange={(event) => selectForComparison(item.id, event.target.checked)}
                      />
                    ) : null}
                    <button
                      type="button"
                      title={item.title}
                      style={branchStyle(index)}
                      onMouseEnter={() => setPreviewBranch(item.id)}
                      onMouseLeave={() => setPreviewBranch(undefined)}
                      onFocus={() => setPreviewBranch(item.id)}
                      onBlur={() => setPreviewBranch(undefined)}
                      data-status={item.status}
                      aria-pressed={comparisonSelection ? comparisonSelection.includes(item.id) : item.id === branch.id}
                      disabled={Boolean(
                        comparisonSelection &&
                        comparisonSelection.length >= 3 &&
                        !comparisonSelection.includes(item.id),
                      )}
                      onClick={() => {
                        if (comparisonSelection) selectForComparison(item.id, !comparisonSelection.includes(item.id));
                        else graphRef.current?.focusBranch(item.id);
                      }}
                    >
                      <strong>{item.title}</strong>
                      <span>
                        {explorationStatusLabel(item)}
                        {state && !item.transferredTaskId && branchNeedsReview(state, item) ? " · 待检查" : ""}
                      </span>
                    </button>
                  </div>
                ))}
              </nav>
            )}
            {comparisonSelection ? (
              <div className="task-exploration-compare-actions">
                <button
                  type="button"
                  disabled={comparisonSelection.length < 2 || comparisonSelection.length > 3}
                  onClick={() => setComparedIds([...comparisonSelection])}
                >
                  {comparedIds ? "更新对比" : "开始对比"} · {comparisonSelection.length}
                </button>
                <button type="button" onClick={closeComparison} aria-label="取消方案对比" title="取消对比">
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            ) : null}
            {!comparedIds ? (
              <section
                key={branch.id}
                className="task-exploration-branch"
                style={branchStyle(branches.indexOf(branch))}
                aria-label={`分支：${branch.title}`}
              >
                <header>
                  <h3>{branch.title}</h3>
                  <span className="task-exploration-status" data-status={branch.status}>
                    {explorationStatusLabel(branch)}
                  </span>
                </header>
                <p className="task-exploration-question">{branch.question}</p>
                {needsReview ? (
                  <div className="task-evolution-notice task-exploration-review">
                    <span>目标已更新</span>
                    {!done ? (
                      <button type="button" onClick={() => open({ type: "review_branch", branchId: branch.id })}>
                        检查此分支
                      </button>
                    ) : null}
                  </div>
                ) : null}
                <div className="task-evolution-actions">
                  {editable ? (
                    <>
                      <button
                        type="button"
                        className="task-exploration-submit"
                        onClick={() => open({ type: "submit_result", branchId: branch.id })}
                      >
                        <Send size={14} aria-hidden="true" /> 提交结论
                      </button>
                      <button type="button" onClick={() => open({ type: "record_progress", branchId: branch.id })}>
                        <NotebookPen size={14} aria-hidden="true" /> 记录分支进展
                      </button>
                    </>
                  ) : null}
                  <div className="task-exploration-tools">
                    {editable && (
                      <button
                        className="task-exploration-minor"
                        type="button"
                        onClick={() => open({ type: "add_step", branchId: branch.id })}
                      >
                        添加步骤
                      </button>
                    )}
                    {!done && !branch.transferredTaskId ? (
                      <button
                        className="task-exploration-minor"
                        type="button"
                        onClick={() =>
                          open({
                            type: "set_branch_status",
                            branchId: branch.id,
                            status:
                              branch.status === "planned" || branch.status === "paused" || branch.status === "ended"
                                ? "exploring"
                                : "ended",
                          })
                        }
                      >
                        调整探索状态
                      </button>
                    ) : null}
                    {!done && !needsReview && !branch.transferredTaskId ? (
                      <button
                        className="task-exploration-minor"
                        type="button"
                        onClick={() => open({ type: "transfer_branch", branchId: branch.id })}
                      >
                        转为独立任务
                      </button>
                    ) : null}
                  </div>
                </div>
                {branch.transferredTaskId ? (
                  transferredTaskHref(state!, branch) ? (
                    <TaskRelationLink
                      taskId={branch.transferredTaskId!}
                      className="task-evolution-link"
                      href={transferredTaskHref(state!, branch)!}
                    >
                      打开独立任务 ↗
                    </TaskRelationLink>
                  ) : (
                    <p className="task-evolution-muted">备份中的转出记录</p>
                  )
                ) : null}
                {branch.steps.length ? (
                  <ul className="task-exploration-steps" aria-label="执行步骤">
                    {branch.steps.map((step) => (
                      <li key={step.id}>
                        <span>
                          {step.done ? (
                            <CircleCheck size={14} aria-hidden="true" />
                          ) : (
                            <CircleDashed size={14} aria-hidden="true" />
                          )}
                          {step.title}
                        </span>
                        {editable ? (
                          <button
                            type="button"
                            className="task-evolution-link"
                            onClick={() =>
                              open({ type: "set_step_done", branchId: branch.id, stepId: step.id, done: !step.done })
                            }
                          >
                            {step.done ? "标记未完成" : "完成步骤"}
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {results.length > 0 && (
                  <h4>
                    <GitMerge size={14} aria-hidden="true" /> 成果结论 · {results.length}
                  </h4>
                )}
                {results.length
                  ? results.map((result, index) => {
                      const adopted = new Set(
                        state?.adoptions
                          .filter((item) => item.resultId === result.id && !item.withdrawnBy)
                          .flatMap((item) => item.selectedPoints.map((point) => point.id)),
                      );
                      return (
                        <details className="task-exploration-result" key={result.id} open={index === 0}>
                          <summary>
                            <strong>{result.summary}</strong>
                            <small>
                              {adopted.size}/{result.points.length} 项已采纳
                            </small>
                          </summary>
                          <time dateTime={result.occurredAt}>{formatDateTime(result.occurredAt)}</time>
                          <ul>
                            {result.points.map((point) => (
                              <li key={point.id}>
                                {point.text}
                                {adopted.has(point.id) ? <small> · 已采纳</small> : null}
                              </li>
                            ))}
                          </ul>
                          {!done &&
                          !branch.transferredTaskId &&
                          !needsReview &&
                          branch.status !== "paused" &&
                          adopted.size < result.points.length ? (
                            <button
                              type="button"
                              onClick={() => open({ type: "adopt_result", branchId: branch.id, resultId: result.id })}
                            >
                              选择成果并纳入主线
                            </button>
                          ) : null}
                        </details>
                      );
                    })
                  : null}
              </section>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function targetIntent(task: Task, target?: TaskEvolutionTarget): EvolutionFormIntent | null {
  const state = task.evolution;
  if (!state || state.status === "done" || !target) return null;
  const branch = state.branches.find((item) => item.id === target.branchId);
  if (!branch || branch.transferredTaskId) return null;
  if (target.action === "review" && branchNeedsReview(state, branch))
    return { type: "review_branch", branchId: branch.id };
  const result = state.results.find((item) => item.id === target.resultId && item.branchId === branch.id);
  if (target.action !== "adopt" || !result || branch.status === "paused" || branchNeedsReview(state, branch))
    return null;
  const adopted = new Set(
    state.adoptions
      .filter((item) => item.resultId === result.id && !item.withdrawnBy)
      .flatMap((item) => item.selectedPoints.map((point) => point.id)),
  );
  return result.points.some((point) => !adopted.has(point.id))
    ? { type: "adopt_result", branchId: branch.id, resultId: result.id }
    : null;
}
