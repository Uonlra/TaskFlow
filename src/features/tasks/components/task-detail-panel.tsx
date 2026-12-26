"use client";

import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import Link from "next/link";
import { useRef, useState } from "react";
import { X } from "lucide-react";

import { ConfirmDialog } from "@/shared/components/common/confirm-dialog";
import { TaskFormDialog } from "@/features/tasks/components/task-form-dialog";
import {
  buildTaskActivity,
  formatDateTime,
  TaskDetailPropertyList,
  TaskDetailTags,
} from "@/features/tasks/components/task-detail-sections";
import { taskEditValues, type TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { Task, TaskListItem } from "@/features/tasks/types/task.types";
import { TaskWorkbenchExploration } from "./task-workbench-exploration";
import { TaskEvolutionGraph } from "./task-evolution-graph";
import { TaskOriginLink } from "./task-origin-link";
import { taskDetailFromListHref } from "@/features/tasks/utils/task-list-navigation";

type TaskDetailPanelProps = {
  task: TaskListItem | null;
  onUpdateTask: (id: string, values: TaskFormValues) => void | Promise<void>;
  onUpdateStatus: (id: string, status: Task["status"]) => void | Promise<void>;
  onDeleteTask: (id: string) => void | Promise<void>;
  onClose?: () => void;
  listQuery?: string;
  onNavigateToTask?: (task: Task) => void;
  initiallyOpenRelations?: boolean;
  detailError?: string | null;
  onRetryDetail?: () => void;
};

type TaskDetailTab = "details" | "activity";

export function TaskDetailPanel({
  task,
  onUpdateTask,
  onUpdateStatus,
  onDeleteTask,
  onClose,
  listQuery,
  onNavigateToTask,
  initiallyOpenRelations = false,
  detailError,
  onRetryDetail,
}: TaskDetailPanelProps) {
  const [activeTab, setActiveTab] = useState<TaskDetailTab>("details");
  const detailsTabRef = useRef<HTMLButtonElement | null>(null);
  const activityTabRef = useRef<HTMLButtonElement | null>(null);

  if (!task) {
    return (
      <aside className="task-detail-panel task-detail-panel--empty" aria-label="任务详情">
        <div>
          <p className="task-detail-panel__empty-label">详情</p>
          <h2>没有选中任务</h2>
          <p>选择一条任务后，会在这里看到详情。</p>
        </div>
      </aside>
    );
  }

  const activityItems = buildTaskActivity(task);
  const hasEvolution = Boolean(task.evolution || task.hasEvolution);
  const needsDetails = hasEvolution && !task.evolution;

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, currentTab: TaskDetailTab) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      return;
    }

    event.preventDefault();
    const nextTab =
      event.key === "Home"
        ? "details"
        : event.key === "End"
          ? "activity"
          : currentTab === "details"
            ? "activity"
            : "details";

    setActiveTab(nextTab);
    (nextTab === "details" ? detailsTabRef : activityTabRef).current?.focus();
  };

  return (
    <aside className="task-detail-panel" aria-label="任务详情" data-lenis-prevent-wheel="true">
      <header className="task-detail-panel__header">
        <div className="task-detail-panel__tabs" role="tablist" aria-label="任务详情视图">
          <button
            ref={detailsTabRef}
            id="task-detail-tab-details"
            type="button"
            role="tab"
            aria-selected={activeTab === "details"}
            aria-controls="task-detail-panel-details"
            tabIndex={activeTab === "details" ? 0 : -1}
            className={
              activeTab === "details"
                ? "task-detail-panel__tab task-detail-panel__tab--active"
                : "task-detail-panel__tab"
            }
            onClick={() => setActiveTab("details")}
            onKeyDown={(event) => handleTabKeyDown(event, "details")}
          >
            详情
          </button>
          <button
            ref={activityTabRef}
            id="task-detail-tab-activity"
            type="button"
            role="tab"
            aria-selected={activeTab === "activity"}
            aria-controls="task-detail-panel-activity"
            tabIndex={activeTab === "activity" ? 0 : -1}
            className={
              activeTab === "activity"
                ? "task-detail-panel__tab task-detail-panel__tab--active"
                : "task-detail-panel__tab"
            }
            onClick={() => setActiveTab("activity")}
            onKeyDown={(event) => handleTabKeyDown(event, "activity")}
          >
            活动
          </button>
        </div>
        {onClose ? (
          <button
            className="task-detail-panel__close"
            type="button"
            onClick={onClose}
            aria-label="关闭详情"
            title="关闭详情"
          >
            <X size={17} aria-hidden="true" />
          </button>
        ) : null}
      </header>

      {needsDetails ? (
        <div className="task-detail-panel__load-status" role={detailError ? "alert" : "status"}>
          <p>{detailError ? `暂时无法显示完整任务详情。${detailError}` : "正在读取任务演进详情…"}</p>
          {detailError && onRetryDetail ? (
            <button type="button" className="tesla-action tesla-action--secondary" onClick={onRetryDetail}>
              重试详情
            </button>
          ) : null}
        </div>
      ) : null}

      <div
        hidden={activeTab !== "details"}
        id="task-detail-panel-details"
        role="tabpanel"
        aria-labelledby="task-detail-tab-details"
        className="task-detail-panel__content"
      >
        <section className="task-detail-panel__summary">
          <h2>{task.title}</h2>
          <TaskDetailPropertyList
            task={task}
            showTimestamps={false}
            onStatusClick={
              hasEvolution ? undefined : () => void onUpdateStatus(task.id, task.status === "done" ? "todo" : "done")
            }
          />
          <div className="task-detail-panel__primary-actions">
            {!needsDetails ? (
              <TaskFormDialog
                lockGoalAndStatus={hasEvolution}
                onSubmitTask={(values) => onUpdateTask(task.id, values)}
                initialValues={taskEditValues(task)}
                triggerLabel="编辑"
                dialogEyebrow="编辑任务"
                dialogTitle="调整这条任务"
                submitLabel="保存修改"
              />
            ) : null}
            <Link
              className="task-detail-panel__exploration-link"
              href={taskDetailFromListHref(task.id, listQuery)}
              onNavigate={() => onNavigateToTask?.(task)}
            >
              {hasEvolution ? (task.status === "done" ? "前往详情重新打开" : "前往详情验收") : "打开完整详情"}
            </Link>
          </div>
        </section>

        {task.description.trim() ? <p className="task-detail-panel__description">{task.description}</p> : null}
        {task.evolution?.goal.successCriteria ? (
          <section className="task-workbench-criteria" aria-label="完成标准">
            <span>完成标准</span>
            <p>{task.evolution.goal.successCriteria}</p>
          </section>
        ) : null}
        <TaskOriginLink evolution={task.evolution} />
        {task.evolution ? (
          <TaskWorkbenchExploration evolution={task.evolution} initiallyOpen={initiallyOpenRelations} />
        ) : null}
        <TaskDetailTags task={task} />
      </div>
      {activeTab === "activity" ? (
        <section
          id="task-detail-panel-activity"
          role="tabpanel"
          aria-labelledby="task-detail-tab-activity"
          className="task-detail-panel__activity"
        >
          {task.evolution && task.evolution.events.length > 1 ? (
            <TaskEvolutionGraph evolution={task.evolution} compact />
          ) : (
            <>
              <div className="task-detail-panel__activity-head">
                <h2>任务活动</h2>
                <p>仅展示任务记录中可以确认的时间节点。</p>
              </div>
              <ol className="task-detail-panel__timeline">
                {activityItems.map((item) => (
                  <li
                    key={item.id}
                    className={`task-detail-panel__timeline-item task-detail-panel__timeline-item--${item.id}`}
                  >
                    <span className="task-detail-panel__timeline-marker" aria-hidden="true" />
                    <div>
                      <div className="task-detail-panel__timeline-meta">
                        <strong>{item.label}</strong>
                        <time dateTime={item.occurredAt}>{formatDateTime(item.occurredAt)}</time>
                      </div>
                      <p>{item.description}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      ) : null}

      {!needsDetails ? (
        <footer className="task-detail-panel__actions">
          <ConfirmDialog
            triggerLabel="删除"
            title="确认删除这条任务？"
            description="删除后会从当前任务本与浏览器本地存储中移除，无法恢复。"
            confirmLabel="确认删除"
            confirmTone="danger"
            onConfirm={() => onDeleteTask(task.id)}
            triggerClassName="tesla-action tesla-action--danger"
          />
        </footer>
      ) : null}
    </aside>
  );
}
