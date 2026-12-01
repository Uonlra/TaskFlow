import { ChevronLeft, ChevronRight } from "lucide-react";
import { PageToolbar } from "@/shared/components/layout/page-toolbar";
import type { Task } from "@/features/tasks/types/task.types";
import { addTaskDays, formatTaskDateParam } from "@/features/tasks/utils/task-date-filters";
import { calendarEntryLabel, compactDate, type CalendarDays, type CalendarEntry } from "../utils/calendar-plan";

const weekdays = ["日", "一", "二", "三", "四", "五", "六"];

export function CalendarToolbar({
  start,
  onWeek,
  onToday,
}: {
  start: Date;
  onWeek: (delta: number) => void;
  onToday: () => void;
}) {
  const from = formatTaskDateParam(start);
  const to = formatTaskDateParam(addTaskDays(start, 6));
  return (
    <PageToolbar
      accessibleTitle="日历"
      className="calendar-plan-toolbar"
      context={
        <>
          <strong aria-hidden="true">日历</strong>
          <span className="calendar-plan-period" aria-label={from + " 至 " + to}>
            {compactDate(from)} – {compactDate(to)}
          </span>
        </>
      }
      controls={
        <div className="calendar-plan-nav" role="group" aria-label="周导航">
          <button type="button" aria-label="上一周" onClick={() => onWeek(-1)}>
            <ChevronLeft />
          </button>
          <button type="button" onClick={onToday}>
            今天
          </button>
          <button type="button" aria-label="下一周" onClick={() => onWeek(1)}>
            <ChevronRight />
          </button>
        </div>
      }
    />
  );
}

export function CalendarWeek({
  start,
  selected,
  today,
  index,
  loading,
  emptyWorkspace,
  onPick,
  onPreview,
  onMore,
}: {
  start: Date;
  selected: string;
  today: string;
  index: CalendarDays;
  loading: boolean;
  emptyWorkspace: boolean;
  onPick: (day: string) => void;
  onPreview: (task: Task) => void;
  onMore: (day: string) => void;
}) {
  const dates = Array.from({ length: 7 }, (_, i) => addTaskDays(start, i));
  const entries = dates.flatMap((d) => index.get(formatTaskDateParam(d)) ?? []);
  function slot(items: CalendarEntry[], limit: number, day: string, planned: boolean) {
    return (
      <div className="calendar-week-slot">
        {items.slice(0, limit).map((entry) => (
          <button
            type="button"
            key={entry.task.id}
            className={"calendar-week-task " + (planned ? "is-plan" : "is-due")}
            onClick={() => onPreview(entry.task)}
          >
            <strong>{entry.task.title}</strong>
            <small>{calendarEntryLabel(entry)}</small>
            {entry.task.status === "done" && <small>✓ 已完成</small>}
          </button>
        ))}
        {items.length > limit && (
          <button type="button" className="calendar-week-more" onClick={() => onMore(day)}>
            另 {items.length - limit} 项{planned ? "计划" : "截止"}
          </button>
        )}
      </div>
    );
  }
  return (
    <section className="calendar-panel card-surface calendar-week" aria-label="七天安排" aria-busy={loading}>
      <header>
        <div>
          <small>
            {start.getFullYear()}
            {start.getFullYear() !== dates[6].getFullYear() && "–" + dates[6].getFullYear()} 年
          </small>
          <h2>七天安排</h2>
        </div>
        <span aria-live="polite">
          {loading
            ? "正在读取任务…"
            : "计划 " +
              entries.filter((e) => e.planned).length +
              " 项 · 截止 " +
              entries.filter((e) => e.due).length +
              " 项"}
        </span>
      </header>
      <div className="calendar-week-days" data-empty={!entries.length}>
        {dates.map((date) => {
          const day = formatTaskDateParam(date),
            items = index.get(day) ?? [];
          return (
            <section key={day} className="calendar-week-day" aria-label={day}>
              <button
                type="button"
                className="calendar-week-date"
                aria-pressed={selected === day}
                onClick={() => onPick(day)}
              >
                <strong>{date.getDate()}</strong>
                {day === today ? "今天" : "周" + weekdays[date.getDay()]}
              </button>
              {slot(
                items.filter((e) => e.planned),
                2,
                day,
                true,
              )}
              {slot(
                items.filter((e) => e.due && !e.planned),
                1,
                day,
                false,
              )}
              {!loading && entries.length > 0 && !items.length && (
                <small className="calendar-week-free">无计划或截止</small>
              )}
            </section>
          );
        })}
      </div>
      {!loading && !entries.length && (
        <p className="calendar-week-empty">
          {emptyWorkspace ? "工作区暂无任务，可在所选日期新建任务。" : "所示七天没有计划或截止任务。"}
        </p>
      )}
    </section>
  );
}

export function CalendarMonth({
  month,
  selected,
  today,
  index,
  onMonth,
  onPick,
}: {
  month: Date;
  selected: string;
  today: string;
  index: CalendarDays;
  onMonth: (delta: number) => void;
  onPick: (day: string) => void;
}) {
  const start = addTaskDays(month, -((month.getDay() + 6) % 7));
  return (
    <section className="calendar-panel calendar-picker card-surface" aria-labelledby="calendar-month-heading">
      <header>
        <h2 id="calendar-month-heading">
          {month.getFullYear()} 年 {month.getMonth() + 1} 月
        </h2>
        <div className="calendar-plan-nav" role="group" aria-label="月导航">
          <button type="button" aria-label="上个月" onClick={() => onMonth(-1)}>
            <ChevronLeft />
          </button>
          <button type="button" aria-label="下个月" onClick={() => onMonth(1)}>
            <ChevronRight />
          </button>
        </div>
      </header>
      <div className="calendar-picker-grid">
        {["一", "二", "三", "四", "五", "六", "日"].map((w) => (
          <small key={w}>{w}</small>
        ))}
        {Array.from({ length: 42 }, (_, i) => {
          const date = addTaskDays(start, i),
            day = formatTaskDateParam(date),
            items = index.get(day) ?? [];
          const planned = items.some((item) => item.planned),
            due = items.some((item) => item.due);
          return (
            <button
              type="button"
              key={day}
              data-calendar-date={day}
              aria-pressed={day === selected}
              aria-current={day === today ? "date" : undefined}
              aria-label={day + (planned ? " 有计划" : "") + (due ? " 有截止" : "")}
              className={month.getMonth() !== date.getMonth() ? "is-outside" : undefined}
              onClick={() => onPick(day)}
            >
              {date.getDate()}
              <span aria-hidden="true">
                {planned && <i className="is-plan" />}
                {due && <i className="is-due" />}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
