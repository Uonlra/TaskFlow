"use client";

import { ChevronLeft, ChevronRight, Hand, Minus, Orbit, Pause, Play, Plus, RotateCcw } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { OrbitField } from "@/features/dashboard/components/orbit-field";
import { useOrbitCamera } from "@/features/dashboard/hooks/use-orbit-camera";
import { useOrbitPage, type OrbitTask } from "@/features/dashboard/hooks/use-orbit-page";
import { maxOrbitZoom, minOrbitZoom, orbitCapacity, orbitFrontRotation } from "@/features/dashboard/utils/orbit-layout";
import { TaskFormDialog } from "@/features/tasks/components/task-form-dialog";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { DashboardTaskPreview } from "@/features/tasks/utils/task-analytics";
import { parseTaskDueDate } from "@/features/tasks/utils/task-date-filters";
import { useReducedMotion } from "@/shared/hooks/use-reduced-motion";

type DashboardEmptyOrbitProps = {
  tasks: OrbitTask[];
  remoteUserId?: string;
  hasAnyTasks?: boolean;
  onPreviewTask: (task: DashboardTaskPreview) => void;
  onCreateTask: (values: TaskFormValues) => Promise<void>;
};

const exampleNodes = ["整理方案", "准备会议", "推进开发", "复盘进度", "记录灵感", "规划下一步"];
const priorityLabels = { high: "高优先级", medium: "中优先级", low: "低优先级" };

export function DashboardEmptyOrbit({
  tasks,
  remoteUserId,
  hasAnyTasks = false,
  onPreviewTask,
  onCreateTask,
}: DashboardEmptyOrbitProps) {
  const spaceRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const camera = useOrbitCamera(spaceRef, reducedMotion || paused);
  const { zoom, dragging, bindings, size, inView, ready, cancelFocus } = camera;
  const capacity = orbitCapacity(size.width);
  const group = useOrbitPage(tasks, capacity, remoteUserId, ready);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tipId, setTipId] = useState<string | null>(null);
  const hintId = useId();
  const selectedIndex = group.visible.findIndex((task) => task.id === selectedId);
  const selected = selectedIndex >= 0;
  const frontAngle = (index: number) => orbitFrontRotation(size.width, group.visible.length, index);
  const examples = !group.total && !group.loading && !group.error && !hasAnyTasks && !group.hasTasks;
  const nodes = examples ? exampleNodes.slice(0, capacity) : group.visible;
  const compact = size.width < 620;
  const pauseLabel = paused ? "播放轨道动画" : "暂停轨道动画";

  // Follow the task by ID if the viewport or task order changes mid-turn.
  // Read the latest content only once the camera reaches the new slot.
  const latest = useRef({ tasks: group.visible, onPreviewTask });
  useLayoutEffect(() => {
    latest.current = { tasks: group.visible, onPreviewTask };
    if (selected) camera.retargetFocus(frontAngle(selectedIndex));
  });

  useEffect(() => {
    if (!selectedId && !tipId) return;
    if (selectedId && !selected) {
      cancelFocus();
      // Completion can unmount the dialog's opener. Wait for the dialog
      // to restore focus first and never interrupt focus elsewhere.
      const frame = requestAnimationFrame(() => {
        if (document.activeElement === document.body) spaceRef.current?.focus({ preventScroll: true });
        setSelectedId(null);
      });
      return () => cancelAnimationFrame(frame);
    }
    const clear = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || (event.target instanceof Element && event.target.closest('[role="dialog"]')))
        return;
      cancelFocus();
      setSelectedId(null);
      setTipId(null);
    };
    window.addEventListener("keydown", clear);
    return () => window.removeEventListener("keydown", clear);
  }, [cancelFocus, selected, selectedId, tipId]);

  const previewTask = (task: DashboardTaskPreview, index: number) => {
    cancelFocus();
    setTipId(null);
    setSelectedId(task.id);
    camera.focusTask(frontAngle(index), (reached) => {
      const current = latest.current;
      const entry = current.tasks.find((item) => item.id === task.id);
      if (!entry) return;
      if (reached) current.onPreviewTask(entry);
      else setSelectedId(null);
    });
  };
  const turnPage = (delta: number) => {
    camera.stop();
    setTipId(null);
    setSelectedId(null);
    group.goTo(group.page + delta);
  };
  const createTask = async (values: TaskFormValues) => {
    await onCreateTask(values);
    setSelectedId(null);
    group.goTo(1);
  };
  const emptyLabel = group.loading ? "加载中" : group.error ? "加载失败" : examples ? "开始任务" : "全部完成";
  const scope = group.total ? `全部 · ${group.total} 项未完成` : emptyLabel;

  return (
    <section
      className="dashboard-empty-orbit"
      aria-label="任务数据空间"
      data-paused={paused || !inView || dragging || reducedMotion}
    >
      <div className="orbit-header">
        <h2>
          <Orbit size={18} aria-hidden="true" />
          任务探索空间
        </h2>
        <span className="orbit-header__scope" aria-live={compact ? "polite" : undefined}>
          {examples ? "示例预览" : compact ? scope : "全部时间"}
        </span>
        <div className="orbit-tools" role="group" aria-label="视角控制">
          <button
            type="button"
            aria-label="缩小"
            title="缩小"
            disabled={zoom <= minOrbitZoom}
            onClick={() => camera.zoomBy(-10)}
          >
            <Minus size={16} />
          </button>
          <span className="orbit-tools__value" aria-live="polite">
            {zoom}%
          </span>
          <button
            type="button"
            aria-label="放大"
            title="放大"
            disabled={zoom >= maxOrbitZoom}
            onClick={() => camera.zoomBy(10)}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            aria-label="重置视角"
            title="重置视角"
            onClick={() => {
              camera.reset();
              setSelectedId(null);
            }}
          >
            <RotateCcw size={16} />
          </button>
          {!reducedMotion && (
            <button type="button" aria-label={pauseLabel} title={pauseLabel} onClick={() => setPaused(!paused)}>
              {paused ? <Play size={15} /> : <Pause size={15} />}
            </button>
          )}
        </div>
      </div>

      <div
        {...bindings}
        ref={spaceRef}
        role="group"
        aria-label="三维任务轨道"
        aria-describedby={hintId}
        aria-busy={group.loading}
        tabIndex={0}
        className={`dashboard-empty-orbit__space${dragging ? " is-dragging" : ""}${selected ? " is-selection-active" : ""}`}
        data-render-mode={reducedMotion ? "static" : "interactive"}
      >
        <span className="visually-hidden" id={hintId}>
          拖动或使用方向键旋转，按加减键缩放，按 Home 键重置视角。按 Tab 选择任务，回车将任务转到前景并打开速览，按 Esc
          取消。
        </span>
        <OrbitField />
        {nodes.map((task, index) =>
          typeof task === "string" ? (
            <span
              key={task}
              className="dashboard-empty-orbit__node dashboard-empty-orbit__node--example"
              aria-hidden="true"
            >
              <span className="orbit-card">
                <span className="orbit-marker" />
                <span className="orbit-title">{task}</span>
              </span>
            </span>
          ) : (
            <OrbitTaskButton
              key={task.id}
              task={task}
              index={index}
              selected={task.id === selectedId}
              showTip={task.id === tipId}
              onTip={setTipId}
              onPreview={previewTask}
            />
          ),
        )}
        <div className="dashboard-empty-orbit__center">
          <strong aria-live="polite">
            {group.total ? (
              <>
                <b>{group.total}</b>项未完成
              </>
            ) : (
              emptyLabel
            )}
          </strong>
          <TaskFormDialog
            onSubmitTask={createTask}
            triggerLabel="创建任务"
            triggerIconOnly={compact}
            triggerClassName="dashboard-empty-orbit__create"
          />
        </div>
      </div>

      <div className="orbit-footer">
        {group.error ? (
          <div className="orbit-retry" role="alert">
            {group.error}
            <button type="button" onClick={() => void group.reload()}>
              重试
            </button>
          </div>
        ) : group.loading ? (
          <p className="dashboard-empty-orbit__hint" role="status">
            正在加载任务…
          </p>
        ) : (
          <p className="dashboard-empty-orbit__hint">
            <Hand size={15} aria-hidden="true" />
            {compact ? "左右拖动旋转" : "拖动旋转 · Shift + 滚轮缩放"}
          </p>
        )}
        {group.pages > 1 && (
          <div className="orbit-pager" role="group" aria-label="任务分组">
            <button type="button" aria-label="上一组任务" disabled={group.page <= 1} onClick={() => turnPage(-1)}>
              <ChevronLeft size={18} />
            </button>
            <span aria-live="polite" aria-atomic="true">
              {group.page} / {group.pages}
            </span>
            <button
              type="button"
              aria-label="下一组任务"
              disabled={group.page >= group.pages}
              onClick={() => turnPage(1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function OrbitTaskButton({
  task,
  index,
  selected,
  showTip,
  onTip,
  onPreview,
}: {
  task: DashboardTaskPreview;
  index: number;
  selected: boolean;
  showTip: boolean;
  onTip: (id: string | null) => void;
  onPreview: (task: DashboardTaskPreview, index: number) => void;
}) {
  const detailsId = useId();
  const status = task.status === "in_progress" ? "进行中" : "待开始";
  const priority = priorityLabels[task.priority];
  const tone = getTaskDueTone(task.dueLabel);
  const due = tone === "none" ? shortDueDate(task) : task.dueLabel;
  const details = `${status} · ${priority} · ${task.dueLabel}`;
  const base = "dashboard-empty-orbit__node";

  return (
    <button
      type="button"
      data-task-preview-id={task.id}
      data-orbit-index={index}
      className={`${base} ${base}--${task.priority} ${base}--${task.status} ${base}--due-${tone}${selected ? " is-selected" : ""}`}
      aria-label={task.title}
      aria-describedby={detailsId}
      aria-pressed={selected}
      aria-haspopup="dialog"
      data-tooltip={details}
      onPointerMove={(event) => {
        // A card passing under a stationary pointer is not a new hover.
        if (!showTip && !event.buttons && event.pointerType !== "touch") onTip(task.id);
      }}
      onPointerLeave={() => {
        if (showTip) onTip(null);
      }}
      onFocus={({ relatedTarget }) => {
        // Restoring focus from a dialog must not reopen the tooltip.
        if (relatedTarget instanceof Element && relatedTarget.closest(".dashboard-empty-orbit")) onTip(task.id);
      }}
      onBlur={() => {
        if (showTip) onTip(null);
      }}
      onClick={(event) => {
        // WebKit doesn't focus buttons on pointer activation. Give the
        // preview dialog a reliable opener to restore on close.
        event.currentTarget.focus({ preventScroll: true });
        onPreview(task, index);
      }}
    >
      <span className="orbit-card">
        <span className="orbit-marker" aria-hidden="true" />
        <span className="orbit-copy">
          <span dir="auto" className="orbit-title">
            {task.title}
          </span>
          <span className="orbit-meta" data-has-due={Boolean(due)}>
            <span>{status}</span>
            <span>{due ?? priority}</span>
          </span>
        </span>
      </span>
      <span aria-hidden="true" className="orbit-tip" data-active={showTip || undefined}>
        <strong dir="auto">{task.title}</strong>
        <span id={detailsId}>{details}</span>
      </span>
    </button>
  );
}

function shortDueDate(task: DashboardTaskPreview) {
  const date = parseTaskDueDate(task);
  if (!date) return null;
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${month}/${day} 截止`;
}

function getTaskDueTone(dueLabel: string) {
  if (dueLabel.includes("已逾期")) return "overdue";
  if (dueLabel.includes("今天到期") || dueLabel.includes("天后到期")) return "near";
  return "none";
}
