"use client";

import { ExternalLink, GitCompareArrows, ListTodo, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ROUTES } from "@/shared/lib/constants/routes";

import styles from "./assistant-chat.module.css";
import { AssistantDialog } from "./assistant-elements";
import { EvolutionPeriod } from "./evolution-period";
import { taskEvolutionFiltersSchema, type TaskEvolutionFilters } from "./task-evolution-filters";
import type { FocusedAssistantTask, TaskChoice } from "./task-focus";
import { TaskPicker } from "./task-picker";

export type TaskContext = {
  task?: FocusedAssistantTask;
  basic?: boolean;
  backlog?: TaskChoice[];
  evolution?: { filters: TaskEvolutionFilters; timeZone?: string; compareBranchId?: string; needsScope?: boolean };
};

export function describeContext({ task, basic, backlog, evolution }: TaskContext) {
  if (evolution?.compareBranchId) return `分支对比 · ${task?.title}`;
  return [
    backlog?.length ? `待办 ${backlog.length} 项` : undefined,
    task && (basic || evolution) && task.title,
    evolution && "演进摘要",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function taskContextBody({ task, basic, backlog, evolution }: TaskContext) {
  const compareBranchId = evolution?.compareBranchId;
  return {
    includeTasks: !compareBranchId && Boolean(backlog?.length),
    taskIds: !compareBranchId && backlog?.length ? backlog.map(({ id }) => id) : undefined,
    focusedTaskId: basic && !compareBranchId ? task?.id : undefined,
    focusedEvolutionTaskId: evolution ? task?.id : undefined,
    evolutionFilters: evolution?.filters,
    compareBranchId,
    timeZone: evolution?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

type Props = {
  accountId: string;
  initial: TaskContext;
  followUp?: boolean;
  chooseBacklog?: boolean;
  canSend: boolean;
  onApply: (value: TaskContext, compare: boolean) => void;
  onClose: () => void;
};

export function TaskContextDialog({ accountId, initial, followUp, chooseBacklog, canSend, onApply, onClose }: Props) {
  const [selection, setSelection] = useState(initial);
  const { task, basic, backlog, evolution } = selection;
  const [multiple, setMultiple] = useState(Boolean(chooseBacklog || (!task && backlog?.length)));
  const [picking, setPicking] = useState(!task);
  const [beforeCompare, setBeforeCompare] = useState<TaskContext>();
  const filters = evolution?.filters ?? {};
  const invalid = !taskEvolutionFiltersSchema.safeParse(filters).success;
  const comparing = evolution?.compareBranchId !== undefined;
  const branchId = filters.scope?.type === "branch" ? filters.scope.branchId : undefined;
  const validPair =
    branchId &&
    evolution?.compareBranchId &&
    branchId !== evolution.compareBranchId &&
    task?.branches.some(({ id }) => id === branchId) &&
    task.branches.some(({ id }) => id === evolution.compareBranchId);
  const sharing = describeContext(selection);

  function startComparison() {
    if (!task || task.branches.length < 2) return;
    const base = task.branches.find(({ id }) => id === branchId) ?? task.branches[0];
    setBeforeCompare(selection);
    setSelection({
      task,
      evolution: {
        filters: { ...filters, scope: { type: "branch", branchId: base.id } },
        compareBranchId: task.branches.length === 2 ? task.branches.find(({ id }) => id !== base.id)?.id : "",
        timeZone: evolution?.timeZone,
      },
    });
  }

  function updateFilters(changes: Partial<TaskEvolutionFilters>) {
    setSelection({
      ...selection,
      evolution: {
        ...evolution,
        filters: { ...filters, ...changes },
        needsScope: evolution?.needsScope && !("scope" in changes),
      },
    });
  }

  function chooseTask(task?: FocusedAssistantTask) {
    setSelection({ task, basic: Boolean(task), backlog });
    setPicking(!task);
  }

  return (
    <AssistantDialog title={comparing ? "对比分支" : followUp ? "确认演进范围" : "关联任务"} onClose={onClose}>
      <div className={styles.contextBody} data-lenis-prevent>
        {!comparing && !followUp && (
          <div className={styles.contextTabs} role="group" aria-label="选择关联方式">
            <button type="button" aria-pressed={!multiple} onClick={() => setMultiple(false)}>
              单项任务{task && (basic || evolution) ? " · 已选" : ""}
            </button>
            <button
              type="button"
              aria-pressed={multiple}
              onClick={() => {
                setMultiple(true);
                setPicking(!task);
              }}
            >
              多项待办{backlog?.length ? ` · ${backlog.length}` : ""}
            </button>
          </div>
        )}
        {multiple ? (
          <TaskPicker
            key="backlog"
            accountId={accountId}
            multiple
            selected={backlog ?? []}
            onChange={(tasks) => setSelection({ ...selection, backlog: tasks.length ? tasks : undefined })}
          />
        ) : (
          <>
            {!picking && task && (
              <div className={styles.selectedTask}>
                <ListTodo size={18} />
                <Link
                  title="返回任务详情"
                  target="_blank"
                  rel="noopener noreferrer"
                  prefetch={false}
                  href={`${ROUTES.tasks}/${encodeURIComponent(task.id)}`}
                >
                  {task.title} <ExternalLink size={13} />
                </Link>
                {!comparing && !followUp && (
                  <>
                    <button type="button" className={styles.textButton} onClick={() => setPicking(true)}>
                      更换
                    </button>
                    <button
                      type="button"
                      aria-label="移除任务"
                      className={styles.iconButton}
                      onClick={() => chooseTask()}
                    >
                      <X size={16} />
                    </button>
                  </>
                )}
              </div>
            )}
            {picking && (
              <TaskPicker
                accountId={accountId}
                onChoose={chooseTask}
                onBack={task ? () => setPicking(false) : undefined}
              />
            )}
            {task && !picking && !comparing && !followUp && (
              <>
                <label className={styles.checkRow}>
                  <input
                    type="checkbox"
                    checked={Boolean(basic)}
                    onChange={(e) => setSelection({ ...selection, basic: e.target.checked })}
                  />
                  <span>
                    <strong>共享任务概况</strong>
                    <small>标题、描述摘要、状态、优先级和日期</small>
                  </span>
                </label>
                <label className={styles.checkRow}>
                  <input
                    type="checkbox"
                    checked={Boolean(evolution)}
                    onChange={(e) =>
                      setSelection({ ...selection, evolution: e.target.checked ? { filters: {} } : undefined })
                    }
                  />
                  <span>
                    <strong>共享演进摘要</strong>
                    <small>任务标题及所选范围内的进展、分支和成果</small>
                  </span>
                </label>
                {task.branches.length >= 2 && (
                  <button type="button" className={styles.secondary} onClick={startComparison}>
                    <GitCompareArrows size={16} /> 对比分支
                  </button>
                )}
              </>
            )}
            {task && !picking && evolution && (
              <div className={styles.filters}>
                {comparing ? (
                  <>
                    <label>
                      基准分支
                      <select
                        value={branchId}
                        onChange={(event) => {
                          const id = event.target.value;
                          setSelection({
                            ...selection,
                            evolution: {
                              ...evolution,
                              filters: { ...filters, scope: { type: "branch", branchId: id } },
                              compareBranchId: evolution.compareBranchId === id ? branchId : evolution.compareBranchId,
                            },
                          });
                        }}
                      >
                        {task.branches.map(({ id, title }, index) => (
                          <option key={id} value={id}>
                            分支 {index + 1} · {title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      对比分支
                      <select
                        value={evolution.compareBranchId}
                        onChange={(event) =>
                          setSelection({
                            ...selection,
                            evolution: { ...evolution, compareBranchId: event.target.value },
                          })
                        }
                      >
                        <option value="">请选择另一条分支</option>
                        {task.branches.map(
                          ({ id, title }, index) =>
                            id !== branchId && (
                              <option key={id} value={id}>
                                分支 {index + 1} · {title}
                              </option>
                            ),
                        )}
                      </select>
                    </label>
                  </>
                ) : (
                  <>
                    {evolution.needsScope && (
                      <p role="alert" className={styles.error}>
                        原分支已不可用，请重新选择演进范围。
                      </p>
                    )}
                    <label>
                      演进范围
                      <select
                        value={
                          evolution.needsScope
                            ? "unavailable"
                            : branchId
                              ? `branch:${branchId}`
                              : (filters.scope?.type ?? "")
                        }
                        onChange={(e) => {
                          const value = e.target.value;
                          updateFilters({
                            scope: value.startsWith("branch:")
                              ? { type: "branch", branchId: value.slice(7) }
                              : value === "mainline"
                                ? { type: "mainline" }
                                : undefined,
                          });
                        }}
                      >
                        {evolution.needsScope && (
                          <option value="unavailable" disabled>
                            请选择范围
                          </option>
                        )}
                        <option value="">主线和所有分支</option>
                        <option value="mainline">仅主线</option>
                        {task.branches.map(({ id, title }, index) => (
                          <option key={id} value={`branch:${id}`}>
                            分支 {index + 1} · {title}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                <EvolutionPeriod filters={filters} timeZone={evolution.timeZone} onChange={updateFilters} />
                {invalid && (
                  <p role="alert" className={styles.error}>
                    开始日期不能晚于结束日期。
                  </p>
                )}
                {comparing && !canSend && (
                  <p role="status" className={styles.error}>
                    请先在助手设置中配置可用的 DeepSeek Key。
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <p className={styles.contextHint}>
        {sharing && !comparing && !followUp && <strong>已选 · {sharing}</strong>}
        {comparing
          ? "仅将两条分支在所选范围内的记录发给 DeepSeek，用于本次对比。"
          : followUp
            ? "确认后，下一条消息会将所选范围的演进摘要发给 DeepSeek。"
            : multiple
              ? "发送时，DeepSeek 会收到勾选待办的标题、状态、优先级和日期。「今天」按计划日或截止日筛选。"
              : "发送消息时，所选摘要会一并发给 DeepSeek。可随时在输入框中取消关联。"}
      </p>
      <div className={styles.dialogActions}>
        <button
          type="button"
          className={styles.secondary}
          onClick={comparing && !followUp ? () => setSelection(beforeCompare ?? { task }) : onClose}
        >
          {comparing && !followUp ? "返回" : "取消"}
        </button>
        <button
          type="button"
          className={styles.primary}
          disabled={
            invalid || evolution?.needsScope || (comparing && (!validPair || !canSend)) || (picking && Boolean(task))
          }
          onClick={() => onApply(selection, comparing)}
        >
          {comparing ? "确认共享并生成对比" : followUp ? "确认共享演进摘要" : sharing ? "确认共享" : "完成"}
        </button>
      </div>
    </AssistantDialog>
  );
}
