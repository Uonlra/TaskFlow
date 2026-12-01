import type { Task } from "@/features/tasks/types/task.types";
import {
  addTaskDays,
  formatTaskDateParam,
  parseTaskDateParam,
  parseTaskDueDate,
} from "@/features/tasks/utils/task-date-filters";

export type CalendarEntry = { task: Task; planned: boolean; due: boolean; deadline?: string };
export type CalendarDays = Map<string, CalendarEntry[]>;

export function indexCalendarTasks(tasks: Task[]): CalendarDays {
  const days: CalendarDays = new Map();
  for (const task of tasks) {
    const due = parseTaskDueDate(task);
    const deadline = due ? formatTaskDateParam(due) : undefined;
    const plan = parseTaskDateParam(task.plannedDate) ? task.plannedDate : undefined;
    for (const day of new Set([plan, deadline])) {
      if (!day) continue;
      const entries = days.get(day) ?? [];
      entries.push({ task, planned: day === plan, due: day === deadline, deadline });
      days.set(day, entries);
    }
  }
  return days;
}

export function calendarWeekStart(selected: Date, today: Date) {
  // Advancing by local calendar days also covers weeks containing a DST change.
  const offset = (selected.getDay() - today.getDay() + 7) % 7;
  return addTaskDays(selected, -offset);
}

export function compactDate(day: string) {
  return Number(day.slice(5, 7)) + "/" + Number(day.slice(8, 10));
}

export function calendarEntryLabel({ task, planned, due, deadline }: CalendarEntry) {
  if (planned && due) return "计划 · 当天截止";
  if (planned) return deadline ? "计划 · " + compactDate(deadline) + " 截止" : "计划执行";
  return task.plannedDate ? "截止 · " + compactDate(task.plannedDate) + " 计划" : "截止 · 执行日待安排";
}
