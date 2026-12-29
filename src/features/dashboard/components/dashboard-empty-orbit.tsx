"use client";

import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CircleCheck,
  Eye,
  Minus,
  Orbit,
  Pause,
  Play,
  Plus,
  RotateCcw,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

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

const exampleNodes: DashboardTaskPreview[] = [
  ["整理方案", "项目规划", "梳理关键需求，标记需要在下一次评审中确认的细节。"],
  ["准备会议", "团队协作", "列出讨论提纲，确认参会人员和会议时间。"],
  ["复盘进度", "工作复盘", "回顾本周完成的工作，记录下一步计划。"],
].map(([title, tag, description], index) => ({
  id: `example-${index}`,
  title,
  description,
  tags: [tag],
  createdAt: "",
  dueLabel: index ? "" : "今天到期",
  status: index ? "todo" : "in_progress",
  priority: index ? "medium" : "high",
}));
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tipId, setTipId] = useState<string | null>(null);
  const clearSelection = () => {
    setSelectedId(null);
    setTipId(null);
  };
  const camera = useOrbitCamera(spaceRef, reducedMotion || paused, clearSelection);
  const { zoom, front, dragging, bindings, size, inView, ready, cancelFocus, stop } = camera;
  const capacity = orbitCapacity(size.width);
  const group = useOrbitPage(tasks, capacity, remoteUserId, ready);
  const hintId = useId();
  const selectedIndex = group.visible.findIndex((task) => task.id === selectedId);
  const selected = selectedIndex >= 0;
  const frontAngle = (index: number) => orbitFrontRotation(group.visible.length, index);
  const examples = !group.total && !group.loading && !group.error && !hasAnyTasks && !group.hasTasks;
  const nodes = examples ? exampleNodes : group.visible;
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
      stop();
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
  }, [cancelFocus, selected, selectedId, stop, tipId]);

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
    stop();
    clearSelection();
    group.goTo(group.page + delta);
  };
  const createTask = async (values: TaskFormValues) => {
    await onCreateTask(values);
    clearSelection();
    camera.browse(0);
    group.goTo(1);
  };
  const emptyLabel = group.loading ? "加载中" : group.error ? "加载失败" : examples ? "示例预览" : "全部完成";
  const current = nodes[front];
  const covers = galleryCovers(nodes.length);
  const retry = group.error && (
    <div className="orbit-retry" role="alert">
      {group.error}
      <button type="button" onClick={() => void group.reload()}>
        重试
      </button>
    </div>
  );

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
        <span className="orbit-header__scope" title="全部时间" aria-live="polite">
          {group.total ? `${group.total} 项未完成` : emptyLabel}
        </span>
        {nodes.length > 0 && (
          <div className="orbit-tools" role="group" aria-label="视角控制">
            <button
              type="button"
              aria-label="缩小"
              title="缩小"
              disabled={zoom <= minOrbitZoom}
              onClick={() => camera.zoomBy(-10)}
            >
              <Minus size={15} />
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
              <Plus size={15} />
            </button>
            <button type="button" aria-label="重置视角" title="重置视角" onClick={camera.reset}>
              <RotateCcw size={15} />
            </button>
            {!reducedMotion && (
              <button type="button" aria-label={pauseLabel} title={pauseLabel} onClick={() => setPaused(!paused)}>
                {paused ? <Play size={14} /> : <Pause size={14} />}
              </button>
            )}
          </div>
        )}
        <TaskFormDialog
          onSubmitTask={createTask}
          triggerLabel="创建任务"
          triggerIconOnly={compact}
          triggerClassName="dashboard-empty-orbit__create"
        />
      </div>
      <div
        {...bindings}
        ref={spaceRef}
        role="group"
        aria-label="三维任务轨道"
        aria-describedby={hintId}
        aria-busy={group.loading}
        tabIndex={nodes.length ? 0 : -1}
        className={`dashboard-empty-orbit__space${dragging ? " is-dragging" : ""}${selected ? " is-selection-active" : ""}`}
        data-render-mode={reducedMotion ? "static" : "interactive"}
        data-empty={(!nodes.length && !group.loading && !group.error) || undefined}
      >
        <span className="visually-hidden" id={hintId}>
          左右拖动或按左右键切换任务，上下键调整俯仰，加减键缩放，Home 键重置视角。
          {examples ? "示例仅供浏览。" : "按回车打开任务速览，Esc 取消。"}
        </span>
        {nodes.map((task, index) => (
          <OrbitTaskButton
            key={task.id}
            task={task}
            index={index}
            cover={covers[index]}
            front={index === front}
            selected={task.id === selectedId}
            example={examples}
            showTip={task.id === tipId}
            onTip={setTipId}
            onPreview={examples ? () => camera.browse(index) : previewTask}
          />
        ))}
        {!nodes.length && (
          <div className="orbit-empty">
            {retry ||
              (group.loading ? (
                <p role="status">正在加载任务…</p>
              ) : (
                <>
                  <CircleCheck size={26} strokeWidth={1.5} aria-hidden="true" />
                  <p>所有任务均已完成</p>
                </>
              ))}
          </div>
        )}
      </div>
      {nodes.length > 0 && retry}
      {(nodes.length > 0 || group.pages > 1) && (
        <div className="orbit-footer">
          {nodes.length > 0 && (
            <p className="dashboard-empty-orbit__hint">{nodes.length > 1 && "拖动旋转 · "}Shift + 滚轮缩放</p>
          )}
          {nodes.length > 1 && (
            <div className="orbit-nav" role="group" aria-label="切换焦点任务">
              <button type="button" aria-label="上一项任务" onClick={() => camera.stepBy(-1)}>
                <ChevronLeft size={18} />
              </button>
              <div className="orbit-dots" aria-hidden="true">
                {nodes.map((task, index) => (
                  <span key={task.id} data-current={front === index || undefined} />
                ))}
              </div>
              <span className="visually-hidden" aria-live="polite" aria-atomic="true">
                第 {front + 1} 项，共 {nodes.length} 项，{current?.title}
              </span>
              <button type="button" aria-label="下一项任务" onClick={() => camera.stepBy(1)}>
                <ChevronRight size={18} />
              </button>
            </div>
          )}
          {group.pages > 1 && (
            <div className="orbit-pager" role="group" aria-label="任务分组">
              <button
                type="button"
                aria-label="上一组任务"
                title="上一组任务"
                disabled={group.page <= 1}
                onClick={() => turnPage(-1)}
              >
                <ChevronsLeft size={16} />
              </button>
              <span aria-live="polite" aria-atomic="true">
                {group.page} / {group.pages}
              </span>
              <button
                type="button"
                aria-label="下一组任务"
                title="下一组任务"
                disabled={group.page >= group.pages}
                onClick={() => turnPage(1)}
              >
                <ChevronsRight size={16} />
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

const landscapes = ["lake", "dunes", "forest"] as const;
type Landscape = (typeof landscapes)[number];

function galleryCovers(count: number) {
  // The first and last cards are neighbours too. Keep the opening triptych
  // distinct even when every task has the same tag or priority.
  const result = Array.from({ length: count }, (_, i) => landscapes[i % landscapes.length]);
  if (count > 2) {
    result[count - 1] = "forest";
    if (result[count - 2] === "forest") result[count - 2] = "lake";
  }
  return result;
}

type OrbitTaskButtonProps = {
  task: DashboardTaskPreview;
  index: number;
  cover: Landscape;
  front: boolean;
  selected: boolean;
  example: boolean;
  showTip: boolean;
  onTip: (id: string | null) => void;
  onPreview: (task: DashboardTaskPreview, index: number) => void;
};

function OrbitTaskButton({
  task,
  index,
  cover,
  front,
  selected,
  example,
  showTip,
  onTip,
  onPreview,
}: OrbitTaskButtonProps) {
  const detailsId = useId();
  const base = "dashboard-empty-orbit__node";
  const details = `${statusLabel(task)} · ${priorityLabels[task.priority]} · ${task.dueLabel}`;
  const tone = getTaskDueTone(task.dueLabel);
  const common = {
    "data-orbit-index": index,
    "data-cover": cover,
    "data-front": front || undefined,
    className: `${base} ${base}--${task.priority} ${base}--${task.status} ${base}--due-${tone}${selected ? " is-selected" : ""}`,
  };

  if (example) {
    return (
      <button
        {...common}
        type="button"
        tabIndex={-1}
        aria-label={`示例：${task.title}`}
        aria-disabled={front}
        onClick={() => {
          if (!front) onPreview(task, index);
        }}
      >
        <OrbitCard task={task} />
      </button>
    );
  }

  return (
    <button
      {...common}
      type="button"
      data-task-preview-id={task.id}
      tabIndex={front ? 0 : -1}
      aria-label={task.title}
      aria-describedby={detailsId}
      aria-pressed={selected}
      aria-haspopup="dialog"
      data-tooltip={details}
      onPointerMove={(event) => {
        if (!showTip && !event.buttons && event.pointerType !== "touch") onTip(task.id);
      }}
      onPointerLeave={() => {
        if (showTip) onTip(null);
      }}
      onFocus={({ relatedTarget }) => {
        if (relatedTarget instanceof Element && relatedTarget.closest(".dashboard-empty-orbit")) onTip(task.id);
      }}
      onBlur={() => {
        if (showTip) onTip(null);
      }}
      onClick={(event) => {
        // WebKit needs an explicit opener to restore after dismissal.
        event.currentTarget.focus({ preventScroll: true });
        onPreview(task, index);
      }}
    >
      <OrbitCard task={task} />
      <span className="visually-hidden" id={detailsId}>
        {details}
      </span>
      <span aria-hidden="true" className="orbit-tip" data-active={showTip || undefined}>
        <Eye size={14} /> 速览
      </span>
    </button>
  );
}

function statusLabel(task: DashboardTaskPreview) {
  return task.status === "in_progress" ? "进行中" : "待开始";
}

function OrbitCard({ task }: { task: DashboardTaskPreview }) {
  const priority = priorityLabels[task.priority];
  const due = getTaskDueTone(task.dueLabel) === "none" ? shortDueDate(task) : task.dueLabel;
  return (
    <span className="orbit-card">
      <span aria-hidden="true" className="orbit-art" />
      <span className="orbit-copy">
        <span className="orbit-project">
          <span dir="auto">{task.tags[0] || priority}</span>
        </span>
        <span dir="auto" className="orbit-title">
          {task.title}
        </span>
        {task.description && (
          <span dir="auto" className="orbit-description">
            {task.description}
          </span>
        )}
        <span className="orbit-meta">
          <span className="orbit-status">
            <span className="orbit-marker" aria-hidden="true" />
            {statusLabel(task)}
          </span>
          {due ? (
            <span className="orbit-due">
              <CalendarDays size={13} />
              {due}
            </span>
          ) : task.tags[0] ? (
            <span>{priority}</span>
          ) : null}
        </span>
      </span>
    </span>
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
