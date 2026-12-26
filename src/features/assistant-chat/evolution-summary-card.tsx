"use client";

import { useAuiState } from "@assistant-ui/react";
import Link from "next/link";
import { createContext, useContext, useId, useMemo, useState } from "react";

import { buildTaskEvolutionHref } from "@/features/tasks/utils/task-evolution-navigation";

import {
  evolutionDateFormatter,
  evolutionSummaryCardSchema,
  formatEvolutionRange,
  type EvolutionSummaryCardData,
} from "./evolution-summary-card-data";
import styles from "./evolution-summary-card.module.css";
import { focusedTaskIdSchema } from "./task-focus";
import { taskReferencePattern, type AssistantTaskReference } from "./task-references";

const previewEventCount = 4;
const eventFilters = {
  all: "全部记录",
  progress: "进展",
  result: "提交成果",
  decision: "采纳与撤回",
} as const;

type EventFilter = keyof typeof eventFilters;

function eventCategory(kind: EvolutionSummaryCardData["events"][number]["kind"]): Exclude<EventFilter, "all"> {
  if (kind === "mainline" || kind === "branch") return "progress";
  return kind === "result" ? "result" : "decision";
}

export type EvolutionFollowUpAction = "followUp" | "editScope" | "compare";
export const EvolutionFollowUpContext = createContext<{
  prepare: (taskId: string, card: EvolutionSummaryCardData, action: EvolutionFollowUpAction) => void;
  loading: boolean;
} | null>(null);

export function EvolutionSummaryPending() {
  const pending = useAuiState(
    ({ thread }) =>
      thread.isRunning &&
      !thread.messages.at(-1)?.metadata.custom.evolutionSummary &&
      !thread.messages.at(-1)?.metadata.custom.branchComparison,
  );
  return pending ? (
    <p className={styles.feedback} role="status">
      正在读取任务演进…
    </p>
  ) : null;
}

export function EvolutionSummaryCard() {
  const raw = useAuiState(({ message }) => message.metadata.custom.evolutionSummary);
  const references = useAuiState(({ message }) => message.metadata.custom.taskReferences) as
    readonly AssistantTaskReference[] | undefined;
  const running = useAuiState(({ message }) => message.status?.type === "running");
  const parsed = useMemo(() => evolutionSummaryCardSchema.safeParse(raw), [raw]);

  if (!parsed.success) return null;
  return <EvolutionTimeline data={parsed.data} references={references} running={running} />;
}

function EvolutionTimeline({
  data,
  references,
  running,
}: {
  data: EvolutionSummaryCardData;
  references: readonly AssistantTaskReference[] | undefined;
  running: boolean;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [eventFilter, setEventFilter] = useState<EventFilter>("all");
  const followUp = useContext(EvolutionFollowUpContext);
  const threadRunning = useAuiState(({ thread }) => thread.isRunning);
  const taskId = focusedTaskIdSchema.safeParse(
    data.query?.taskId ?? references?.find((reference) => reference.eventId === undefined)?.id,
  ).data;
  const dateFormatter = useMemo(() => evolutionDateFormatter(data.timeZone), [data.timeZone]);
  const isBranchCard = data.query ? data.query.scope?.type === "branch" : /^分支 \d+ · /.test(data.line);
  const events = useMemo(
    () => data.events.toReversed().sort((left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt)),
    [data.events],
  );
  const counts = { all: events.length, progress: 0, result: 0, decision: 0 };
  for (const event of events) counts[eventCategory(event.kind)]++;
  const availableFilters = (Object.keys(eventFilters) as EventFilter[]).filter(
    (filter) => counts[filter] > 0 || filter === eventFilter,
  );
  const filteredEvents =
    eventFilter === "all" ? events : events.filter(({ kind }) => eventCategory(kind) === eventFilter);
  const hiddenCount = Math.max(0, filteredEvents.length - previewEventCount);
  const visibleEvents = expanded ? filteredEvents : filteredEvents.slice(0, previewEventCount);
  const scope = data.query?.scope;

  return (
    <section className={styles.card} aria-labelledby={`${id}-heading`}>
      <header className={styles.header}>
        <h3 id={`${id}-heading`}>演进摘要</h3>
        <p>{data.taskTitle}</p>
        <dl className={styles.scope}>
          <div>
            <dt>范围</dt>
            <dd>{data.line}</dd>
          </div>
          <div>
            <dt>日期</dt>
            <dd>{formatEvolutionRange(data)}</dd>
          </div>
          <div>
            <dt>匹配记录</dt>
            <dd>{data.totalEvents} 条</dd>
          </div>
        </dl>
        <p className={styles.timeZone}>时区 {data.timeZone}</p>
        {taskId && (
          <Link
            className={styles.sourceLink}
            href={buildTaskEvolutionHref(taskId, { branchId: scope?.type === "branch" ? scope.branchId : undefined })}
            target="_blank"
            rel="noopener noreferrer"
            prefetch={false}
          >
            {scope?.type === "branch" ? "打开分支演进" : "打开任务演进"}
          </Link>
        )}
      </header>

      {events.length > 0 ? (
        <div className={styles.body}>
          {availableFilters.length > 2 && (
            <div className={styles.eventFilter}>
              <label htmlFor={`${id}-event-filter`}>筛选摘要记录</label>
              <select
                id={`${id}-event-filter`}
                value={eventFilter}
                onChange={(event) => {
                  setEventFilter(event.currentTarget.value as EventFilter);
                  setExpanded(false);
                }}
              >
                {availableFilters.map((filter) => (
                  <option key={filter} value={filter}>
                    {eventFilters[filter]}（{counts[filter]}）
                  </option>
                ))}
              </select>
            </div>
          )}
          {hiddenCount > 0 && (
            <button
              className={styles.toggle}
              type="button"
              aria-expanded={expanded}
              aria-controls={`${id}-events`}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "收起较早记录" : `展开其余 ${hiddenCount} 条`}
            </button>
          )}
          <ol className={styles.timeline} id={`${id}-events`} aria-label="演进记录，最新在前">
            {visibleEvents.map((event) => {
              const marker = event.reference.matchAll(taskReferencePattern).next().value?.[1];
              const reference = references?.[Number(marker) - 1];
              return (
                <li key={event.reference} data-kind={event.kind}>
                  <div className={styles.eventHeading}>
                    <strong>{event.title}</strong>
                    {event.adoptionStatus === "已撤回" && <span className={styles.withdrawn}>已撤回</span>}
                    {reference?.eventId && (
                      <Link
                        href={buildTaskEvolutionHref(reference.id, { eventId: reference.eventId })}
                        prefetch={false}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`查看原始记录：${reference.title}（新标签页）`}
                      >
                        查看原始记录 <span aria-hidden="true">↗</span>
                      </Link>
                    )}
                  </div>
                  <div className={styles.eventMeta}>
                    <time dateTime={event.occurredAt}>{dateFormatter.format(new Date(event.occurredAt))}</time>
                    <span>{event.branch ?? "主线"}</span>
                  </div>
                  {event.detail && <p>{event.detail}</p>}
                </li>
              );
            })}
          </ol>
          {filteredEvents.length === 0 && <p className={styles.feedback}>摘要中没有这类记录。</p>}
          {data.totalEvents > events.length && (
            <p className={styles.feedback}>本次摘要包含 {events.length} 条记录。可缩小日期或分支范围查找其余记录。</p>
          )}
        </div>
      ) : (
        <p className={`${styles.body} ${styles.feedback}`}>
          {data.hasHistory ? "当前范围内没有匹配的演进记录。" : "这条任务还没有演进记录。"}
        </p>
      )}
      {followUp && taskId && (
        <div className={styles.followUpActions} role="group" aria-label="继续查询演进记录">
          <button
            type="button"
            disabled={threadRunning || followUp.loading}
            onClick={() => followUp.prepare(taskId, data, "followUp")}
          >
            按此范围追问
          </button>
          <button
            type="button"
            disabled={threadRunning || followUp.loading}
            onClick={() => followUp.prepare(taskId, data, "editScope")}
          >
            调整查询范围
          </button>
          {isBranchCard && (
            <button
              type="button"
              disabled={threadRunning || followUp.loading}
              onClick={() => followUp.prepare(taskId, data, "compare")}
            >
              与另一分支对比
            </button>
          )}
        </div>
      )}
      {running && (
        <p className={styles.progress} role="status">
          正在生成解读…
        </p>
      )}
    </section>
  );
}
