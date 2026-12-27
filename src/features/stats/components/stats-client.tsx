"use client";

import Link from "next/link";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { DataEmptyState } from "@/shared/components/common/data-empty-state";
import { PageToolbar } from "@/shared/components/layout/page-toolbar";

import { EChartsClient } from "@/shared/components/charts/echarts-client";
import {
  buildTaskPriorityOption,
  buildTaskStatusOption,
  buildTaskTagTopOption,
  buildTaskComparisonOption,
} from "@/shared/components/charts/task-chart-options";
import { buildDashboardStats } from "@/features/tasks/utils/task-analytics";
import type {
  DashboardAnalyticsRange,
  DashboardDistributionItem,
  DashboardStats,
  DashboardTrendPoint,
} from "@/features/tasks/utils/task-analytics";
import type { TaskPriority, TaskStatus } from "@/features/tasks/types/task.types";
import {
  buildTasksHref,
  DASHBOARD_RANGE_VALUES,
  STATS_QUERY_KEYS,
  type DashboardRangeValue,
} from "@/shared/lib/constants/query-params";
import { useAuth } from "@/features/auth/providers/auth-provider";
import { buildStatsTrend, formatStatsDateRange, getStatsRangeStart } from "@/features/stats/stats-trend";
import { getTaskWeekEnd } from "@/features/tasks/utils/task-date-filters";
import { useTaskStore } from "@/features/tasks/store/task-store";

type StatsClientProps = {
  initialRange: DashboardRangeValue;
};

const rangeOptions: Array<{ value: DashboardRangeValue; label: string }> = [
  { value: DASHBOARD_RANGE_VALUES.today, label: "今天" },
  { value: DASHBOARD_RANGE_VALUES.week, label: "本周" },
  { value: DASHBOARD_RANGE_VALUES.all, label: "全部" },
];

// Date ranges roll over at local midnight. Today's trend also gains a bucket every four hours.
function getStatsClockBucket() {
  const now = new Date();
  return now.setHours(Math.floor(now.getHours() / 4) * 4, 0, 0, 0);
}

function subscribeStatsClock(onChange: () => void) {
  const timer = window.setInterval(onChange, 30_000);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onChange);
  };
}

const getServerClockBucket = () => null;

export function StatsClient({ initialRange }: StatsClientProps) {
  const { user, isConfigured, isLoading: isAuthLoading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tasks = useTaskStore((state) => state.tasks);
  const isLoading = useTaskStore((state) => state.isLoading);
  const taskError = useTaskStore((state) => state.error);
  const lastLoadedUserId = useTaskStore((state) => state.lastLoadedUserId);
  const syncTasks = useTaskStore((state) => state.syncTasks);
  const range = parseStatsRange(searchParams.get(STATS_QUERY_KEYS.range) ?? initialRange);
  const clockBucket = useSyncExternalStore(subscribeStatsClock, getStatsClockBucket, getServerClockBucket);

  useEffect(() => {
    if (isConfigured && !isLoading && !taskError && user?.id && lastLoadedUserId !== user.id) {
      void syncTasks(user.id);
    }
  }, [isConfigured, isLoading, taskError, lastLoadedUserId, syncTasks, user?.id]);

  const isSyncing = isAuthLoading || isLoading || Boolean(isConfigured && user && lastLoadedUserId !== user.id);
  const report = useMemo(() => {
    if (clockBucket === null) return null;
    const now = new Date();
    const start = getStatsRangeStart(range, now);
    const end = range === "week" ? getTaskWeekEnd(now) : now;
    const trend = buildStatsTrend(tasks, range, now);
    return {
      stats: buildDashboardStats(tasks, { range, referenceDate: start, trendDays: 0 }),
      trend,
      scopeLabel: range === "all" ? "全部时间" : formatStatsDateRange(start, end),
      trendDates: formatStatsDateRange(trend.startDate, now),
    };
  }, [range, tasks, clockBucket]);
  const rangeLabel = rangeOptions.find((item) => item.value === range)?.label ?? "本周";

  const handleRangeChange = (nextRange: DashboardRangeValue) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set(STATS_QUERY_KEYS.range, nextRange);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  let emptyState = null;
  if (taskError) {
    emptyState = (
      <DataEmptyState
        title="统计暂时无法加载"
        description={taskError}
        action={
          <button type="button" disabled={isLoading} onClick={() => void syncTasks(user?.id)}>
            重新加载
          </button>
        }
      />
    );
  } else if (isSyncing || !report) {
    emptyState = <DataEmptyState title="正在加载统计" description="正在汇总当前工作区的任务数据。" />;
  } else if (!tasks.length) {
    emptyState = (
      <DataEmptyState
        title="还没有可统计的任务"
        description="创建任务后，可以在这里查看趋势和分布。"
        action={<Link href="/tasks">去任务页</Link>}
      />
    );
  } else if (!report.stats.totalCount) {
    emptyState = (
      <DataEmptyState
        title={`${rangeLabel}暂无任务`}
        description="这个时间范围内没有创建、更新、完成或到期的任务。"
        action={
          range !== "all" ? (
            <button type="button" onClick={() => handleRangeChange("all")}>
              查看全部
            </button>
          ) : undefined
        }
      />
    );
  }

  return (
    <section className="stats-shell">
      <StatsToolbar range={range} scopeLabel={report?.scopeLabel ?? rangeLabel} onRangeChange={handleRangeChange} />
      {emptyState ??
        (report && (
          <>
            <StatsTrendSection
              points={report.trend.points}
              intervalLabel={report.trend.intervalLabel}
              dateLabel={report.trendDates}
            />
            <StatsOverview stats={report.stats} />
            <div className="stats-distribution-grid">
              <StatsStatusSection items={report.stats.statusDistribution} total={report.stats.totalCount} />
              <StatsPrioritySection items={report.stats.priorityDistribution} />
              <StatsTagSection items={report.stats.tagTop} />
            </div>
            {report.stats.overdueRisk.some((row) => row.count > 0) ? (
              <StatsRiskSection rows={report.stats.overdueRisk} />
            ) : null}
          </>
        ))}
    </section>
  );
}

export function StatsToolbar({
  range,
  scopeLabel,
  onRangeChange,
}: {
  range: DashboardRangeValue;
  scopeLabel: string;
  onRangeChange: (range: DashboardRangeValue) => void;
}) {
  return (
    <PageToolbar
      accessibleTitle="统计"
      className="page-toolbar--compact stats-toolbar"
      context={
        <>
          <strong className="page-toolbar__title" aria-hidden="true">
            统计
          </strong>
          <span className="stats-toolbar__scope" aria-live="polite">
            {scopeLabel}
          </span>
        </>
      }
      controls={
        <select
          className="page-toolbar__control stats-toolbar__range"
          aria-label="统计范围"
          value={range}
          onChange={(event) => onRangeChange(parseStatsRange(event.target.value))}
        >
          {rangeOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      }
    />
  );
}

function StatsOverview({
  stats,
}: {
  stats: Pick<DashboardStats, "completedCount" | "totalCount" | "completionRate" | "overdueCount">;
}) {
  return (
    <section className="stats-overview card-surface" aria-label="关键指标">
      <div className="stats-panel__head">
        <h2>范围内任务进度</h2>
        <span>按创建、更新、完成或截止日期纳入</span>
      </div>
      <dl>
        <div>
          <dt>已完成</dt>
          <dd>
            {stats.completedCount}
            <small> / {stats.totalCount} 项</small>
          </dd>
        </div>
        <div>
          <dt>完成率</dt>
          <dd>{stats.completionRate}%</dd>
        </div>
        <div className={stats.overdueCount > 0 ? "is-attention" : undefined}>
          <dt>逾期任务</dt>
          <dd>{stats.overdueCount}</dd>
        </div>
      </dl>
    </section>
  );
}

function StatsTrendSection({
  points,
  intervalLabel,
  dateLabel,
}: {
  points: DashboardTrendPoint[];
  intervalLabel: string;
  dateLabel: string;
}) {
  const created = points.reduce((sum, point) => sum + point.created, 0);
  const completed = points.reduce((sum, point) => sum + point.completed, 0);

  return (
    <section className="stats-panel stats-panel--trend card-surface" aria-labelledby="stats-trend-heading">
      <div className="stats-panel__head">
        <h2 id="stats-trend-heading">新增与完成趋势</h2>
        <span>
          {points.length ? `${dateLabel} · ` : ""}截至当前 · {intervalLabel}
        </span>
      </div>
      {points.length ? (
        <EChartsClient
          className="stats-echart stats-echart--large"
          ariaLabel={`统计趋势图，${dateLabel}新增 ${created} 项，完成 ${completed} 项`}
          getOption={(resolveColor) => buildTaskComparisonOption(points, { created, completed }, resolveColor)}
        />
      ) : (
        <DataEmptyState
          variant="panel"
          title="暂无新增或完成记录"
          description="所选范围内有任务，但没有可绘制的新增或完成记录。"
        />
      )}
    </section>
  );
}

function StatsStatusSection({ items, total }: { items: Array<DashboardDistributionItem<TaskStatus>>; total: number }) {
  return (
    <section className="stats-panel card-surface">
      <div className="stats-panel__head">
        <h2>状态分布</h2>
      </div>
      <div className="stats-status-chart">
        <EChartsClient
          className="stats-echart stats-echart--status"
          ariaLabel={`状态分布图，共 ${total} 项`}
          getOption={(resolveColor) => buildTaskStatusOption(items, resolveColor)}
          getClickHref={(params) => {
            const item = findDistributionItemByChartName(items, params);
            return item ? buildTasksHref({ status: item.value }) : undefined;
          }}
        />
        <span className="stats-status-chart__total" aria-hidden="true">
          <strong>{total}</strong>项任务
        </span>
      </div>
      <ul className="stats-status-legend" aria-label="各状态任务数">
        {items.map((item) => (
          <li key={item.value}>
            <Link href={buildTasksHref({ status: item.value })}>
              <span className="stats-status-legend__dot" style={{ background: item.color }} aria-hidden="true" />
              <span>{item.label}</span>
              <strong>{item.count}</strong>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function StatsPrioritySection({ items }: { items: Array<DashboardDistributionItem<TaskPriority>> }) {
  return (
    <section className="stats-panel card-surface">
      <div className="stats-panel__head">
        <h2>优先级分布</h2>
      </div>
      <EChartsClient
        className="stats-echart"
        ariaLabel={`优先级分布图，${items.map((item) => `${item.label} ${item.count} 项`).join("，")}`}
        getOption={(resolveColor) => buildTaskPriorityOption(items, resolveColor)}
        getClickHref={(params) => {
          const item = findDistributionItemByChartName(items, params);
          return item ? buildTasksHref({ priority: item.value }) : undefined;
        }}
      />
    </section>
  );
}

function StatsTagSection({ items }: { items: DashboardStats["tagTop"] }) {
  return (
    <section className="stats-panel card-surface">
      <div className="stats-panel__head">
        <h2>标签 Top 5</h2>
      </div>
      {items.length ? (
        <EChartsClient
          className="stats-echart"
          ariaLabel={`标签 Top 5 图，${items.map((item) => `${item.tag} ${item.count} 项`).join("，")}`}
          getOption={(resolveColor) => buildTaskTagTopOption(items, resolveColor)}
          getClickHref={(params) => {
            const tag = getChartParamName(params);
            return tag ? buildTasksHref({ tag }) : undefined;
          }}
        />
      ) : (
        <DataEmptyState variant="panel" title="暂无标签数据" description="为任务添加标签后显示排行。" />
      )}
    </section>
  );
}

function StatsRiskSection({ rows }: { rows: DashboardStats["overdueRisk"] }) {
  return (
    <section className="stats-panel card-surface" aria-labelledby="stats-risk-heading">
      <div className="stats-panel__head">
        <h2 id="stats-risk-heading">风险诊断</h2>
        <span>按截止日期与优先级评估</span>
      </div>
      <ul className="stats-risk-list">
        {rows.map((row) => (
          <li key={row.level}>
            <Link href={buildTasksHref({ risk: row.level })}>
              <span className="stats-risk-list__label">
                <strong>{row.label}</strong>
                <small>{row.helper}</small>
              </span>
              <b style={{ color: row.count ? row.color : undefined }}>{row.count}</b>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function parseStatsRange(value: string | null | undefined): DashboardAnalyticsRange {
  if (value === DASHBOARD_RANGE_VALUES.today || value === DASHBOARD_RANGE_VALUES.all) {
    return value;
  }

  return DASHBOARD_RANGE_VALUES.week;
}

function findDistributionItemByChartName<TValue extends string>(
  items: Array<DashboardDistributionItem<TValue>>,
  params: unknown,
) {
  const name = getChartParamName(params);
  return items.find((item) => item.label === name || item.label.replace("优先级", "") === name);
}

function getChartParamName(params: unknown) {
  if (!params || typeof params !== "object" || !("name" in params)) {
    return "";
  }

  const name = (params as { name?: unknown }).name;

  return typeof name === "string" ? name : "";
}
