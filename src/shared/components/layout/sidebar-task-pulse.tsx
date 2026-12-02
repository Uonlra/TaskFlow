"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";

import { useAuth } from "@/features/auth/providers/auth-provider";
import { useTaskStore } from "@/features/tasks/store/task-store";
import { buildTrendData } from "@/features/tasks/utils/task-analytics";
import { ROUTES } from "@/shared/lib/constants/routes";

function CompletionSparkline({ trend }: { trend: ReturnType<typeof buildTrendData> }) {
  const peak = Math.max(1, ...trend.map((day) => day.completed));
  const heights = trend.map((day) => 24 - (day.completed / peak) * 20);
  const points = heights.map((height, index) => `${3 + index * 10},${height}`).join(" ");

  return (
    <svg className="dashboard-sidebar-pulse__chart" viewBox="0 0 96 28" role="img">
      <title>{trend.map((day) => `${day.label} 完成 ${day.completed} 项`).join("，")}</title>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="93" cy={heights[heights.length - 1]} r="2.5" fill="currentColor" />
    </svg>
  );
}

export function SidebarTaskPulse() {
  const { user, isLoading: isAuthLoading } = useAuth();
  const tasks = useTaskStore((state) => state.tasks);
  const isReady = useTaskStore(
    (state) =>
      state.hasLoadedTasks && !state.isLoading && !state.error && state.lastLoadedUserId === (user?.id ?? null),
  );
  const trend = !isAuthLoading && isReady ? buildTrendData(tasks, { days: 10 }) : null;
  const total = trend?.reduce((sum, day) => sum + day.completed, 0);

  return (
    <Link
      className="dashboard-sidebar-pulse"
      href={ROUTES.stats}
      aria-label={`最近 10 天完成${total === undefined ? "数暂不可用" : ` ${total} 项`}，前往统计查看趋势`}
    >
      <div className="dashboard-sidebar-pulse__head">
        <span>最近 10 天完成数</span>
        <ArrowUpRight size={14} aria-hidden="true" />
      </div>
      <div className="dashboard-sidebar-pulse__body">
        <span className="dashboard-sidebar-pulse__value">
          <strong>{total ?? "--"}</strong>
          {trend && " 项"}
        </span>
        {trend ? (
          <CompletionSparkline trend={trend} />
        ) : (
          <span className="dashboard-sidebar-pulse__empty">前往统计查看趋势</span>
        )}
      </div>
    </Link>
  );
}
