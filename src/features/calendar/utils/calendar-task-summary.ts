import type { Task, TaskStatus } from "@/features/tasks/types/task.types";
import { formatTaskDateParam } from "@/features/tasks/utils/task-date-filters";
import { indexCalendarTasks, type CalendarEntry } from "./calendar-plan";

export type CalendarStatus = TaskStatus | "overdue";

export type CalendarDaySummary = {
  total: number;
  done: number;
  inProgress: number;
  todo: number;
  overdue: number;
  statusDots: CalendarStatus[];
};

const statusOrder: CalendarStatus[] = ["overdue", "in_progress", "todo", "done"];

export function buildCalendarTaskSummaries(tasks: Task[], today: Date = new Date()) {
  return Object.fromEntries(
    Array.from(indexCalendarTasks(tasks), ([day, entries]) => [day, summarizeCalendarDay(entries, today)]),
  );
}

export function summarizeCalendarDay(entries: CalendarEntry[], today: Date) {
  const summary = createEmptySummary();
  const todayParam = formatTaskDateParam(today);
  for (const { task, due, deadline } of entries) {
    summary.total += 1;

    if (task.status === "done") {
      summary.done += 1;
    } else if (task.status === "in_progress") {
      summary.inProgress += 1;
    } else {
      summary.todo += 1;
    }

    if (task.status !== "done" && due && deadline && deadline < todayParam) {
      summary.overdue += 1;
    }
  }
  summary.statusDots = statusOrder.filter((status) => hasCalendarStatus(summary, status)).slice(0, 3);
  return summary;
}

function createEmptySummary(): CalendarDaySummary {
  return {
    total: 0,
    done: 0,
    inProgress: 0,
    todo: 0,
    overdue: 0,
    statusDots: [],
  };
}

function hasCalendarStatus(summary: CalendarDaySummary, status: CalendarStatus) {
  if (status === "overdue") return summary.overdue > 0;
  if (status === "in_progress") return summary.inProgress > 0;
  return summary[status] > 0;
}
