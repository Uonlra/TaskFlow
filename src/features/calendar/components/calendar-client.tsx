"use client";

import { TaskEditConflictError } from "@/features/tasks/domain/task-edit";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { DataEmptyState } from "@/shared/components/common/data-empty-state";
import { CalendarToolbar, CalendarWeek, CalendarMonth } from "./calendar-schedule";
import { CalendarScheduleExisting } from "./calendar-schedule-existing";
import { calendarWeekStart, indexCalendarTasks } from "../utils/calendar-plan";

import { CalendarDayAgenda } from "@/features/calendar/components/calendar-day-agenda";
import { TaskQuickViewDialog } from "@/features/tasks/components/task-quick-view-dialog";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { Task, TaskPriority } from "@/features/tasks/types/task.types";
import {
  addTaskDays,
  formatTaskDateParam,
  hasTaskDueDate,
  parseTaskDateParam,
  parseTaskDueDate,
  startOfTaskDay,
} from "@/features/tasks/utils/task-date-filters";
import { getTaskDueMeta } from "@/features/tasks/utils/task-deadline";
import { summarizeCalendarDay } from "../utils/calendar-task-summary";
import {
  buildTasksHref,
  CALENDAR_QUERY_KEYS,
  DASHBOARD_RANGE_VALUES,
  type BuildTasksHrefInput,
  type DashboardRangeValue,
} from "@/shared/lib/constants/query-params";
import { useToast } from "@/shared/providers/toast-provider";
import { useCalendarTasks } from "@/features/calendar/hooks/use-calendar-tasks";
import type { TaskAttentionCounts } from "@/features/tasks/types/task-query";

type CalendarClientProps = {
  initialDate: string;
  initialRange: DashboardRangeValue;
};

const rangeOptions: Array<{ value: DashboardRangeValue; label: string }> = [
  { value: DASHBOARD_RANGE_VALUES.today, label: "今天" },
  { value: DASHBOARD_RANGE_VALUES.week, label: "本周" },
  { value: DASHBOARD_RANGE_VALUES.all, label: "全部" },
];

const priorityLabels: Record<TaskPriority, string> = {
  high: "高",
  medium: "中",
  low: "低",
};

const priorityScore: Record<TaskPriority, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

export function CalendarClient({ initialDate, initialRange }: CalendarClientProps) {
  const { showToast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const dateParam = parseCalendarDate(searchParams.get(CALENDAR_QUERY_KEYS.date) ?? initialDate);
  const range = parseCalendarRange(searchParams.get(CALENDAR_QUERY_KEYS.range) ?? initialRange);
  const weekPanel = useRef<HTMLDivElement>(null);
  const previewTaskId = searchParams.get(CALENDAR_QUERY_KEYS.task);
  const selectedDate = useMemo(() => parseTaskDateParam(dateParam) ?? startOfTaskDay(new Date()), [dateParam]);
  const todayParam = formatTaskDateParam(new Date());
  const today = useMemo(() => parseTaskDateParam(todayParam)!, [todayParam]);
  const weekStart = useMemo(() => calendarWeekStart(selectedDate, today), [selectedDate, today]);
  const monthParam = searchParams.get("month") ?? dateParam.slice(0, 7);
  const month = useMemo(
    () => parseTaskDateParam(monthParam + "-01") ?? new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1),
    [monthParam, selectedDate],
  );
  const monthGridStart = getCalendarGridStart(month);
  const rangeFrom = formatTaskDateParam(monthGridStart);
  const rangeTo = formatTaskDateParam(addTaskDays(monthGridStart, 42));

  const {
    tasks,
    hasAnyTasks,
    attention: attentionCounts,
    isLoading,
    error,
    reload,
    createTask,
    listUnscheduled,
    getCurrentTask,
    updateTask,
    updateTaskStatus,
    deleteTask,
    executeEvolution,
  } = useCalendarTasks({
    from: rangeFrom,
    to: rangeTo,
    calendarFrom: formatTaskDateParam(weekStart),
    calendarTo: formatTaskDateParam(addTaskDays(weekStart, range === "all" ? 36 : 13)),
  });
  const isSyncing = isLoading;
  const dueTasks = useMemo(() => tasks.filter(hasValidDueDate), [tasks]);
  const index = useMemo(() => indexCalendarTasks(sortCalendarTasks(tasks)), [tasks]);
  const entries = index.get(dateParam) ?? [];
  const selectedDaySummary = summarizeCalendarDay(entries, today);
  const previewTask = tasks.find((task) => task.id === previewTaskId) ?? null;
  const upcomingTasks = useMemo(
    () => buildUpcomingTasks(dueTasks, selectedDate, range),
    [dueTasks, range, selectedDate],
  );
  const attention = attentionCounts.overdueCount || attentionCounts.nearDueCount ? attentionCounts : null;
  const rangeLabel = rangeOptions.find((item) => item.value === range)?.label ?? "本周";
  const isAccountEmpty = !isLoading && !hasAnyTasks;

  useEffect(() => {
    const panel = weekPanel.current;
    if (!panel || typeof ResizeObserver === "undefined") return;
    let width = panel.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (width !== panel.offsetWidth) {
        width = panel.offsetWidth;
        panel.style.removeProperty("block-size");
      }
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, [error]);

  const updateCalendar = (input: { date?: string; month?: string; range?: DashboardRangeValue }) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set(CALENDAR_QUERY_KEYS.date, input.date ?? dateParam);
    params.set(CALENDAR_QUERY_KEYS.range, input.range ?? range);
    if (input.month) params.set("month", input.month);
    else if (input.date) params.delete("month");
    params.delete(CALENDAR_QUERY_KEYS.drawer);
    params.delete(CALENDAR_QUERY_KEYS.task);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const openTaskPreview = useCallback(
    (task: Task) => {
      const params = new URLSearchParams(searchParams.toString());
      params.delete(CALENDAR_QUERY_KEYS.drawer);
      params.set(CALENDAR_QUERY_KEYS.task, task.id);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const closeTaskPreview = useCallback(() => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete(CALENDAR_QUERY_KEYS.task);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [pathname, router, searchParams]);

  const handleCreateTask = async (values: TaskFormValues) => {
    try {
      const refreshed = await createTask(values);
      showToast({
        title: "任务已创建",
        description: refreshed ? `“${values.title}” 已保存。` : "任务已保存，但日历刷新失败，请稍后重试。",
        tone: refreshed ? "success" : "info",
      });
    } catch (error) {
      showToast({
        title: "创建任务失败",
        description: error instanceof Error ? error.message : "请稍后再试。",
        tone: "error",
      });
      throw error;
    }
  };

  const handleUpdateTask = async (task: Task, values: TaskFormValues) => {
    try {
      const refreshed = await updateTask(task.id, values);
      showToast({
        title: "任务已更新",
        description: refreshed ? `“${values.title}” 的修改已保存。` : "修改已保存，但日历刷新失败，请稍后重试。",
        tone: refreshed ? "success" : "info",
      });
    } catch (error) {
      if (error instanceof TaskEditConflictError) throw error;
      showToast({
        title: "更新失败",
        description: error instanceof Error ? error.message : "请稍后再试。",
        tone: "error",
      });
      throw error;
    }
  };

  const handleToggleTaskComplete = async (task: Task) => {
    const status = task.status === "done" ? "todo" : "done";
    try {
      const refreshed = await updateTaskStatus(task.id, status);
      showToast({
        title: "状态已更新",
        description: refreshed
          ? `“${task.title}” 已标记为${status === "done" ? "已完成" : "待开始"}。`
          : "状态已保存，但日历刷新失败，请稍后重试。",
        tone: refreshed ? "success" : "info",
      });
    } catch (error) {
      showToast({
        title: "状态更新失败",
        description: error instanceof Error ? error.message : "请稍后再试。",
        tone: "error",
      });
    }
  };

  const handleDeleteTask = async (task: Task) => {
    try {
      const refreshed = await deleteTask(task.id);
      closeTaskPreview();
      showToast({
        title: "任务已删除",
        description: refreshed ? `“${task.title}” 已从当前日期移除。` : "任务已删除，但日历刷新失败。",
        tone: refreshed ? "success" : "info",
      });
    } catch (error) {
      showToast({
        title: "删除失败",
        description: error instanceof Error ? error.message : "请稍后再试。",
        tone: "error",
      });
      throw error;
    }
  };

  const navigateWeek = (day: string) => {
    weekPanel.current?.style.removeProperty("block-size");
    updateCalendar({ date: day });
  };
  const toolbar = (
    <CalendarToolbar
      start={weekStart}
      onWeek={(delta) => navigateWeek(formatTaskDateParam(addTaskDays(selectedDate, delta * 7)))}
      onToday={() => navigateWeek(todayParam)}
    />
  );
  const pickMonthDay = (day: string) => {
    const panel = weekPanel.current;
    if (panel && (day < formatTaskDateParam(weekStart) || day > formatTaskDateParam(addTaskDays(weekStart, 6)))) {
      panel.style.blockSize = panel.getBoundingClientRect().height + "px";
    }
    updateCalendar({ date: day, month: formatTaskDateParam(month).slice(0, 7) });
  };
  if (error)
    return (
      <section className="calendar-shell">
        {toolbar}
        <DataEmptyState
          title="日历加载失败"
          description={error}
          action={
            <button className="tesla-action tesla-action--secondary" onClick={() => void reload()}>
              重试加载
            </button>
          }
        />
      </section>
    );
  return (
    <section className="calendar-shell calendar-planner">
      {toolbar}
      <div className="calendar-week-viewport" ref={weekPanel} data-lenis-prevent-wheel="true">
        <CalendarWeek
          start={weekStart}
          today={todayParam}
          selected={dateParam}
          index={index}
          loading={isLoading}
          emptyWorkspace={isAccountEmpty}
          onPick={navigateWeek}
          onPreview={openTaskPreview}
          onMore={(day) => {
            navigateWeek(day);
            const agenda = document.getElementById("calendar-day-agenda");
            agenda?.focus({ preventScroll: true });
            agenda?.scrollIntoView({ block: "nearest" });
          }}
        />
      </div>
      <div className="calendar-detail-grid">
        <CalendarMonth
          month={month}
          selected={dateParam}
          today={todayParam}
          index={index}
          onPick={pickMonthDay}
          onMonth={(delta) =>
            updateCalendar({
              month: formatTaskDateParam(new Date(month.getFullYear(), month.getMonth() + delta, 1)).slice(0, 7),
            })
          }
        />
        <CalendarDayAgenda
          date={selectedDate}
          dateParam={dateParam}
          entries={entries}
          summary={selectedDaySummary}
          isLoading={isLoading}
          onCreateTask={handleCreateTask}
          onPreviewTask={openTaskPreview}
          scheduleAction={
            <CalendarScheduleExisting
              key={"schedule-" + dateParam}
              day={dateParam}
              load={listUnscheduled}
              onSchedule={async (candidate) => {
                const task = await getCurrentTask(candidate.id);
                if (!task || task.status === "done" || task.plannedDate)
                  throw new Error("任务已变更，请重新选择待安排任务。");
                await handleUpdateTask(task, {
                  title: task.title,
                  description: task.description,
                  status: task.status,
                  priority: task.priority,
                  tags: task.tags.join(", "),
                  dueDate: task.dueDate,
                  plannedDate: dateParam,
                });
              }}
            />
          }
        />
      </div>
      <details className="calendar-reminders card-surface">
        <summary>
          任务提醒与筛选 {attentionCounts.overdueCount > 0 && <small>{attentionCounts.overdueCount} 项已逾期</small>}
        </summary>
        {attention && <CalendarAttentionBar attention={attention} />}
        <div className="calendar-reminder-range" role="group" aria-label="截止提醒范围">
          {rangeOptions.map((option) => (
            <button
              key={option.value}
              aria-pressed={option.value === range}
              onClick={() => updateCalendar({ range: option.value })}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="calendar-layout-grid">
          {range !== "today" && !isAccountEmpty && (
            <CalendarUpcomingPanel
              tasks={upcomingTasks}
              range={range}
              rangeLabel={rangeLabel}
              selectedDate={selectedDate}
              isSyncing={isSyncing}
            />
          )}
          <CalendarQuickLinks />
        </div>
      </details>
      <TaskQuickViewDialog
        task={previewTask}
        onExecuteEvolution={(task, command) => executeEvolution(task.id, command)}
        onClose={closeTaskPreview}
        onUpdateTask={handleUpdateTask}
        onToggleComplete={handleToggleTaskComplete}
        onDelete={handleDeleteTask}
      />
    </section>
  );
}

type CalendarAttention = TaskAttentionCounts;

function CalendarAttentionBar({ attention }: { attention: CalendarAttention }) {
  const allAttentionHref = buildTasksHref({ due: attention.nearDueCount ? "near" : "overdue" });

  return (
    <section className="calendar-attention card-surface" aria-label="任务提醒" aria-live="polite">
      <span className="calendar-attention__label">需要关注</span>
      <div className="calendar-attention__items">
        {attention.overdueCount ? (
          <Link
            className="calendar-attention__item calendar-attention__item--overdue"
            href={buildTasksHref({ due: "overdue" })}
          >
            <span className="calendar-attention__dot" aria-hidden="true" />
            <span>已逾期</span>
            <strong>{attention.overdueCount}</strong>
            <span>项</span>
          </Link>
        ) : null}
        {attention.nearDueCount ? (
          <Link
            className="calendar-attention__item calendar-attention__item--near"
            href={buildTasksHref({ due: "near" })}
          >
            <span className="calendar-attention__dot" aria-hidden="true" />
            <span>近期到期</span>
            <strong>{attention.nearDueCount}</strong>
            <span>项</span>
          </Link>
        ) : null}
      </div>
      <Link className="calendar-attention__all" href={allAttentionHref}>
        查看任务
      </Link>
    </section>
  );
}

function CalendarUpcomingPanel({
  tasks,
  range,
  rangeLabel,
  selectedDate,
  isSyncing,
}: {
  tasks: Task[];
  range: DashboardRangeValue;
  rangeLabel: string;
  selectedDate: Date;
  isSyncing: boolean;
}) {
  return (
    <section className="calendar-panel card-surface">
      <div className="calendar-panel__head calendar-panel__head--inline">
        <div>
          <span className="calendar-eyebrow">截止提醒</span>
          <h2>近期截止</h2>
          <small>
            {rangeLabel} · {formatTaskDateParam(addTaskDays(selectedDate, 1))} 至{" "}
            {formatTaskDateParam(addTaskDays(selectedDate, range === "all" ? 29 : 6))}
          </small>
        </div>
        <Link href={buildCalendarTasksHref(formatTaskDateParam(selectedDate), range)}>查看全部</Link>
      </div>
      <div className="calendar-task-list">
        {tasks.length ? (
          tasks.map((task) => {
            const dueMeta = getTaskDueMeta(task);
            return (
              <Link
                key={task.id}
                href={getTaskCalendarHref(task)}
                className={`calendar-task-row calendar-task-row--${task.priority}`}
              >
                <span aria-hidden="true" />
                <div>
                  <strong>{task.title}</strong>
                  <small>{dueMeta.label}</small>
                </div>
                <b>{priorityLabels[task.priority]}</b>
              </Link>
            );
          })
        ) : (
          <CalendarEmptyState
            label={isSyncing ? "同步中" : "暂无近期截止"}
            description={isSyncing ? "数据准备完成后自动显示。" : "当前范围没有临近截止的任务。"}
          />
        )}
      </div>
    </section>
  );
}

function CalendarQuickLinks() {
  return (
    <section className="calendar-panel calendar-quick-panel card-surface">
      <div className="calendar-panel__head">
        <span className="calendar-eyebrow">快捷入口</span>
        <h2>任务筛选</h2>
      </div>
      <div className="calendar-quick-links">
        <Link href={buildTasksHref({ due: "today" })}>今日截止</Link>
        <Link href={buildTasksHref({ due: "overdue" })}>已逾期</Link>
        <Link href={buildTasksHref({ due: "upcoming" })}>即将到期</Link>
        <Link href={buildTasksHref({ priority: "high" })}>高优先级</Link>
      </div>
    </section>
  );
}

function CalendarEmptyState({ label, description }: { label: string; description: string }) {
  return <DataEmptyState variant="panel" title={label} description={description} />;
}

function buildCalendarTasksHref(dateParam: string, range: DashboardRangeValue, input: BuildTasksHrefInput = {}) {
  if (range === DASHBOARD_RANGE_VALUES.all) {
    return buildTasksHref({ ...input, range });
  }

  if (range === DASHBOARD_RANGE_VALUES.week) {
    return buildTasksHref({ ...input, date: dateParam, range });
  }

  return buildTasksHref({ ...input, date: dateParam });
}
function getCalendarGridStart(date: Date) {
  const monthStart = new Date(date.getFullYear(), date.getMonth(), 1);
  const mondayOffset = monthStart.getDay() === 0 ? 6 : monthStart.getDay() - 1;
  return addTaskDays(monthStart, -mondayOffset);
}

function buildUpcomingTasks(dueTasks: Task[], selectedDate: Date, range: DashboardRangeValue) {
  if (range === DASHBOARD_RANGE_VALUES.today) return [];
  const activeTasks = dueTasks.filter((task) => task.status !== "done");
  const start = addTaskDays(startOfTaskDay(selectedDate), 1);
  const end = addTaskDays(startOfTaskDay(selectedDate), range === DASHBOARD_RANGE_VALUES.all ? 30 : 7);

  return sortCalendarTasks(
    activeTasks.filter((task) => {
      const dueDate = parseTaskDueDate(task);
      return dueDate && dueDate >= start && dueDate < end;
    }),
  ).slice(0, 6);
}

function sortCalendarTasks(tasks: Task[]) {
  return [...tasks].sort((left, right) => {
    if (left.status === "done" && right.status !== "done") return 1;
    if (left.status !== "done" && right.status === "done") return -1;

    const leftDueMeta = getTaskDueMeta(left);
    const rightDueMeta = getTaskDueMeta(right);

    if (leftDueMeta.isOverdue !== rightDueMeta.isOverdue) {
      return leftDueMeta.isOverdue ? -1 : 1;
    }

    const priorityDiff = priorityScore[right.priority] - priorityScore[left.priority];
    if (priorityDiff !== 0) {
      return priorityDiff;
    }

    return (
      (parseTaskDueDate(left)?.getTime() ?? Number.POSITIVE_INFINITY) -
      (parseTaskDueDate(right)?.getTime() ?? Number.POSITIVE_INFINITY)
    );
  });
}

function getTaskCalendarHref(task: Task) {
  const dueDate = parseTaskDueDate(task);

  if (dueDate) {
    return buildTasksHref({ date: formatTaskDateParam(dueDate) });
  }

  return buildTasksHref();
}

function hasValidDueDate(task: Task) {
  return hasTaskDueDate(task);
}

function parseCalendarRange(value: string | null | undefined): DashboardRangeValue {
  if (value === DASHBOARD_RANGE_VALUES.today || value === DASHBOARD_RANGE_VALUES.all) {
    return value;
  }

  return DASHBOARD_RANGE_VALUES.week;
}

function parseCalendarDate(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return formatTaskDateParam(new Date());
  }

  const date = parseTaskDateParam(value);

  if (!date || formatTaskDateParam(date) !== value) {
    return formatTaskDateParam(new Date());
  }

  return value;
}
