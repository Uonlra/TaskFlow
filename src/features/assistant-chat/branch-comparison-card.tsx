"use client";

import { useAuiState } from "@assistant-ui/react";
import Link from "next/link";
import { useMemo } from "react";
import { buildTaskEvolutionHref } from "@/features/tasks/utils/task-evolution-navigation";
import { branchComparisonSchema, comparisonGroups } from "./branch-comparison-data";
import { evolutionDateFormatter, formatEvolutionRange } from "./evolution-summary-card-data";
import { taskReferencePattern, type AssistantTaskReference } from "./task-references";
import styles from "./evolution-summary-card.module.css";

export function BranchComparisonCard() {
  const raw = useAuiState(({ message }) => message.metadata.custom.branchComparison);
  const references = useAuiState(({ message }) => message.metadata.custom.taskReferences) as
    readonly AssistantTaskReference[] | undefined;
  const running = useAuiState(({ message }) => message.status?.type === "running");
  const data = useMemo(() => branchComparisonSchema.safeParse(raw).data, [raw]);
  const formatter = useMemo(() => evolutionDateFormatter(data?.timeZone ?? "UTC"), [data?.timeZone]);
  if (!data) return null;
  return (
    <section className={`${styles.card} ${styles.comparison}`} aria-label="双分支对比">
      <header className={styles.header}>
        <h3>双分支对比</h3>
        <p>{data.taskTitle}</p>
        <p className={styles.timeZone}>
          {formatEvolutionRange(data)} · {data.timeZone}
        </p>
        <dl className={styles.scope}>
          {data.branches.map((branch) => (
            <div key={branch.branchId}>
              <dt>{branch.label}</dt>
              <dd>匹配 {branch.totalEvents} 条</dd>
              <dd>
                <Link
                  className={styles.sourceLink}
                  href={buildTaskEvolutionHref(data.taskId, { branchId: branch.branchId })}
                  target="_blank"
                  rel="noopener noreferrer"
                  prefetch={false}
                  aria-label={`打开分支演进：${branch.label}（新标签页）`}
                >
                  打开分支演进
                </Link>
              </dd>
            </div>
          ))}
        </dl>
      </header>
      {(Object.keys(comparisonGroups) as (keyof typeof comparisonGroups)[]).map((key) => (
        <section key={key} className={styles.compareGroup} aria-label={comparisonGroups[key]}>
          <h4>{comparisonGroups[key]}</h4>
          {data.branches.every((branch) => !branch[key].count) ? (
            <p className={styles.feedback}>两条分支在此范围内均无记录</p>
          ) : (
            <div className={styles.compareSides}>
              {data.branches.map((branch) => {
                const group = branch[key];
                return (
                  <div role="group" aria-label={branch.label} key={branch.branchId}>
                    <strong>{branch.label}</strong>
                    {group.count === 0 ? (
                      <p className={styles.feedback}>范围内无记录</p>
                    ) : (
                      <ul>
                        {group.events.map((event) => {
                          const marker = event.reference.matchAll(taskReferencePattern).next().value?.[1];
                          const target = references?.[Number(marker) - 1];
                          return (
                            <li key={event.reference}>
                              <span>{event.title}</span>
                              {event.detail && <p>{event.detail}</p>}
                              <time dateTime={event.occurredAt}>{formatter.format(new Date(event.occurredAt))}</time>
                              {target?.eventId && (
                                <Link
                                  href={buildTaskEvolutionHref(target.id, { eventId: target.eventId })}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  prefetch={false}
                                  aria-label={`查看原始记录：${target.title}（新标签页）`}
                                >
                                  查看原始记录
                                </Link>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {group.events.length < group.count && (
                      <p className={styles.feedback}>
                        显示最近 {group.events.length} 条，共 {group.count} 条
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ))}
      {running && (
        <p role="status" className={styles.progress}>
          正在生成差异解读…
        </p>
      )}
    </section>
  );
}
