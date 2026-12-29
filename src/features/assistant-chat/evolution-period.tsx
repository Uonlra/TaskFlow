import styles from "./assistant-chat.module.css";
import { evolutionDateFormatter } from "./evolution-summary-card-data";
import type { TaskEvolutionFilters } from "./task-evolution-filters";

type Period = Pick<TaskEvolutionFilters, "fromDate" | "throughDate">;

// Build day boundaries as calendar dates so daylight saving changes never shorten a range.
export function recentPeriod(days: number, timeZone: string, now = new Date()): Period {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const throughDate = `${date.year}-${date.month}-${date.day}`;
  const from = new Date(throughDate);
  from.setUTCDate(from.getUTCDate() - days + 1);
  return { fromDate: from.toISOString().slice(0, 10), throughDate };
}

export function EvolutionPeriod({
  filters,
  timeZone,
  onChange,
}: {
  filters: Period;
  timeZone?: string;
  onChange: (period: Period) => void;
}) {
  const zone = evolutionDateFormatter(timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone).resolvedOptions()
    .timeZone;
  return (
    <>
      <div className={styles.scopeOptions} role="group" aria-label="日期快捷选择">
        <button
          type="button"
          aria-pressed={!filters.fromDate && !filters.throughDate}
          onClick={() => onChange({ fromDate: undefined, throughDate: undefined })}
        >
          不限日期
        </button>
        {[7, 30].map((days) => {
          const period = recentPeriod(days, zone);
          return (
            <button
              type="button"
              key={days}
              aria-pressed={filters.fromDate === period.fromDate && filters.throughDate === period.throughDate}
              onClick={() => onChange(period)}
            >
              近 {days} 天
            </button>
          );
        })}
      </div>
      <div className={styles.draftOptions}>
        <label>
          开始日期
          <input
            type="date"
            value={filters.fromDate ?? ""}
            max={filters.throughDate}
            onChange={(e) => onChange({ fromDate: e.target.value || undefined })}
          />
        </label>
        <label>
          结束日期
          <input
            type="date"
            value={filters.throughDate ?? ""}
            min={filters.fromDate}
            onChange={(e) => onChange({ throughDate: e.target.value || undefined })}
          />
        </label>
      </div>
      <small>时区 {zone}，包含开始和结束当天</small>
    </>
  );
}
