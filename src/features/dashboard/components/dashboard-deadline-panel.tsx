import Link from "next/link";

import { getTaskDueMeta } from "@/features/tasks/utils/task-deadline";
import type { DashboardStats } from "@/features/tasks/utils/task-analytics";
import { buildTasksHref } from "@/shared/lib/constants/query-params";

type DashboardDeadlinePanelProps = {
  stats: DashboardStats;
  isLoading: boolean;
  onPreviewTask: (task: DashboardStats["upcomingDeadlines"][number]) => void;
};

const statusLabels = { todo: "待开始", in_progress: "进行中", done: "已完成" };

export function DashboardDeadlinePanel({ stats, isLoading, onPreviewTask }: DashboardDeadlinePanelProps) {
  const { overdueCount, overdueRisk, range, upcomingDeadlines } = stats;
  const visibleDeadlines = upcomingDeadlines.slice(0, 2);
  const risks = overdueRisk.filter((risk) => risk.count > 0);
  const scope = { today: "今天范围内", week: "本周范围内", all: "全部任务中" }[range];

  return (
    <section className="dashboard-v2-panel dashboard-v2-deadlines" aria-label="截止与风险">
      <div className="dashboard-v2-panel__head">
        <h2>截止与风险</h2>
        <Link href={buildTasksHref({ range: "all", sort: "due_asc" })}>全部截止任务</Link>
      </div>
      {isLoading ? (
        <p className="dashboard-v2-panel-note" role="status">
          正在加载截止任务…
        </p>
      ) : (
        <>
          {overdueCount > 0 ? (
            <div className="dashboard-v2-deadlines__alert">
              <strong>
                {scope}有 {overdueCount} 项逾期
              </strong>
              <Link href={buildTasksHref({ risk: "overdue" })}>查看逾期</Link>
            </div>
          ) : (
            <p className="dashboard-v2-panel-note">{scope}暂无逾期</p>
          )}
          {visibleDeadlines.length > 0 && (
            <ul className="dashboard-v2-deadlines__list" aria-label="优先处理列表之外的截止任务">
              {visibleDeadlines.map((task) => {
                const { isOverdue } = getTaskDueMeta(task);

                return (
                  <li key={task.id}>
                    <button type="button" data-task-preview-id={task.id} onClick={() => onPreviewTask(task)}>
                      <span className="dashboard-v2-deadlines__task-title" title={task.title}>
                        {task.title}
                      </span>
                      <span className="dashboard-v2-deadlines__status">{statusLabels[task.status]}</span>
                      <span
                        className={isOverdue ? "dashboard-v2-deadlines__due is-overdue" : "dashboard-v2-deadlines__due"}
                      >
                        {task.dueLabel}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {risks.length > 0 && (
            <ul className="dashboard-v2-deadlines__risks" aria-label="按风险查看任务">
              {risks.map((risk) => (
                <li key={risk.level}>
                  <Link href={buildTasksHref({ risk: risk.level })} title={risk.helper}>
                    {risk.label} <strong style={{ color: risk.color }}>{risk.count}</strong>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
