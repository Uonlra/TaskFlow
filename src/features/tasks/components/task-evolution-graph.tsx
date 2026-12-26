"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowLeftToLine,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronsDown,
  Crosshair,
  GitBranch,
  GitFork,
  GitMerge,
  List,
  ListFilter,
  X,
} from "lucide-react";
import type { TaskEvolution } from "@/features/tasks/types/task-evolution.types";
import {
  buildEvolutionGraph,
  buildEvolutionGraphRows,
  compactEvolutionRows,
  projectEvolutionGraph,
  EVOLUTION_ROW_HEIGHT,
  EVOLUTION_LANE_WIDTH,
  EVOLUTION_GRAPH_INSET,
  EVOLUTION_PAGE_SIZE,
  type EvolutionGraphNode,
} from "@/features/tasks/utils/task-evolution-graph";
import { describeEvolutionEvent } from "@/features/tasks/utils/task-evolution-presentation";
import { TaskEvolutionEventDetails } from "./task-evolution-event-details";
import { formatDateTime } from "./task-detail-sections";
import { buildTaskEvolutionHref } from "@/features/tasks/utils/task-evolution-navigation";
import { EvolutionGraphLegend, EvolutionGraphPlot } from "./task-evolution-graph-plot";

type TaskEvolutionGraphProps = {
  evolution: TaskEvolution;
  compact?: boolean;
  onSelectBranch?: (branchId: string) => void;
  onWithdraw?: (adoptionId: string) => void;
  actionsDisabled?: boolean;
  initialEventId?: string;
};

export function TaskEvolutionGraph(props: TaskEvolutionGraphProps) {
  return <TaskEvolutionGraphView key={`${props.evolution.taskId}:${props.initialEventId ?? ""}`} {...props} />;
}

function TaskEvolutionGraphView({
  evolution,
  compact = false,
  onSelectBranch,
  onWithdraw,
  actionsDisabled = false,
  initialEventId,
}: TaskEvolutionGraphProps) {
  const [selectedId, setSelectedId] = useState<string | null>(initialEventId ?? null);
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(initialEventId ? [initialEventId] : []));
  const [limit, setLimit] = useState(compact ? 5 : EVOLUTION_PAGE_SIZE);
  const [focusedBranch, setFocusedBranch] = useState("");
  const [hoveredBranch, setHoveredBranch] = useState<string | undefined>();
  const [branchScroll, setBranchScroll] = useState<"fits" | "start" | "between" | "end">("fits");
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const scrollRef = useRef<HTMLDivElement>(null);
  const columnHeadRef = useRef<HTMLDivElement>(null);
  const initialFocusRef = useRef<string | undefined>(undefined);
  const headingId = useId();
  const guideId = useId();
  const inspectorId = useId();
  const inspectorHeadingRef = useRef<HTMLHeadingElement>(null);
  const branchColors = useMemo(
    () => new Map(evolution.branches.map((branch, index) => [branch.id, `var(--evolution-branch-${index % 6})`])),
    [evolution.branches],
  );
  function colorForBranch(branchId?: string) {
    return (branchId && branchColors.get(branchId)) || "var(--evolution-mainline)";
  }
  function colorForNode(node: EvolutionGraphNode) {
    if (node.marker === "withdrawn") return "var(--visual-urgent)";
    if (node.event.kind === "complete") return "var(--visual-completed)";
    return colorForBranch(!node.main || node.marker === "fork" || node.marker === "merge" ? node.branchId : undefined);
  }
  const topology = useMemo(() => buildEvolutionGraph(evolution), [evolution]);
  const allRows = useMemo(() => {
    const rows = buildEvolutionGraphRows(topology, showAll, expanded);
    return compact ? compactEvolutionRows(rows) : rows;
  }, [topology, showAll, expanded, compact]);
  // Keep a selected old node reachable when changing the collapse mode.
  const selectedRow = allRows.findIndex((row) => row.type === "event" && row.id === selectedId);
  const visibleLimit = Math.max(limit, selectedRow + 1);
  const graph = useMemo(
    () => projectEvolutionGraph(topology, allRows, visibleLimit),
    [topology, allRows, visibleLimit],
  );
  const selected = topology.nodes.find((node) => node.event.id === selectedId);
  const selectedDetails = selected ? describeEvolutionEvent(evolution, selected.event) : undefined;
  const selectedAction = selected?.event.command?.action;
  const sourceResultId =
    selectedDetails?.adoption?.resultId ??
    (selectedAction?.type === "adopt_result" ? selectedAction.resultId : undefined);
  const sourceResult = sourceResultId ? evolution.results.find((result) => result.id === sourceResultId) : undefined;
  const sourceNode = sourceResultId ? topology.nodes.find((node) => node.event.id === sourceResultId) : undefined;
  const navigableRows = allRows.filter((row) => row.type === "event");
  const selectedIndex = navigableRows.findIndex((row) => row.id === selectedId);
  const canScrollBranches = branchScroll !== "fits";
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const measureOverflow = () => {
      const maxScroll = scroll.scrollWidth - scroll.clientWidth;
      if (maxScroll <= 1) setBranchScroll("fits");
      else if (scroll.scrollLeft <= 1) setBranchScroll("start");
      else if (scroll.scrollLeft >= maxScroll - 1) setBranchScroll("end");
      else setBranchScroll("between");
    };
    const frame = requestAnimationFrame(measureOverflow);
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measureOverflow);
    resize?.observe(scroll);
    scroll.addEventListener("scroll", measureOverflow, { passive: true });
    if (!resize) window.addEventListener("resize", measureOverflow);
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      scroll.removeEventListener("scroll", measureOverflow);
      if (!resize) window.removeEventListener("resize", measureOverflow);
    };
  }, [graph.width, graph.rows.length]);

  const revealLane = useCallback((lane: number) => {
    const scroll = scrollRef.current;
    const record = scroll?.querySelector<HTMLElement>(".task-evolution-graph-record");
    if (!scroll || !record || !scroll.querySelector(".task-evolution-graph-svg")?.getClientRects().length) return;
    const available = record.getBoundingClientRect().left - scroll.getBoundingClientRect().left - scroll.clientLeft;
    const x = EVOLUTION_GRAPH_INSET + lane * EVOLUTION_LANE_WIDTH;
    if (x - scroll.scrollLeft < 14 || x - scroll.scrollLeft > available - 14)
      scroll.scrollLeft = Math.max(0, x - available / 2);
  }, []);
  const revealRow = useCallback(
    (id: string, focus = true) => {
      const row = rowRefs.current.get(id);
      if (focus) row?.focus({ preventScroll: true });
      // Inspector navigation should scroll the list without moving the page
      // away from the controls the user is operating.
      const scroll = scrollRef.current;
      if (row && scroll) {
        const bounds = row.getBoundingClientRect();
        const viewportTop = scroll.getBoundingClientRect().top + scroll.clientTop;
        const top = viewportTop + (columnHeadRef.current?.offsetHeight ?? 0);
        const bottom = viewportTop + scroll.clientHeight;
        if (bounds.top < top) scroll.scrollTop += bounds.top - top;
        else if (bounds.bottom > bottom) scroll.scrollTop += bounds.bottom - bottom;
      }
      if (focus) row?.scrollIntoView({ block: "nearest", inline: "nearest" });
      const node = topology.nodes.find((item) => item.event.id === id);
      if (node) revealLane(node.lane);
    },
    [topology, revealLane],
  );
  useEffect(() => {
    if (!initialEventId || initialFocusRef.current === initialEventId) return;
    const frame = requestAnimationFrame(() => {
      revealRow(initialEventId);
      initialFocusRef.current = initialEventId;
    });
    return () => cancelAnimationFrame(frame);
  }, [initialEventId, revealRow]);
  const highlighted = focusedBranch || hoveredBranch;
  const dim = (branchId?: string) => Boolean(highlighted && branchId && branchId !== highlighted);
  const latestEventId = topology.nodes.at(-1)?.event.id;

  function closeInspector() {
    setLimit(visibleLimit);
    setSelectedId(null);
    if (selectedId) revealRow(selectedId);
  }

  function selectEvent(id: string) {
    if (id === selectedId) {
      closeInspector();
      return;
    }
    setLimit(visibleLimit);
    setExpanded((ids) => new Set([...ids, id]));
    setSelectedId(id);
    requestAnimationFrame(() => revealRow(id, false));
  }
  function locateEvent(id: string, focus = true) {
    const rowIndex = allRows.findIndex((row) => (row.type === "event" ? row.id === id : row.eventIds.includes(id)));
    if (rowIndex < 0) return;
    setExpanded((ids) => new Set([...ids, id]));
    setLimit((current) => Math.max(current, rowIndex + EVOLUTION_PAGE_SIZE));
    setSelectedId(id);
    requestAnimationFrame(() => revealRow(id, focus));
  }
  function emphasizeBranch(branchId: string) {
    setFocusedBranch(branchId);
    if (!branchId) {
      if (scrollRef.current) scrollRef.current.scrollLeft = 0;
      return;
    }
    const latest = topology.nodes.filter((node) => node.branchId === branchId).at(-1);
    if (latest) {
      const rowIndex = allRows.findIndex((row) =>
        row.type === "event" ? row.id === latest.event.id : row.eventIds.includes(latest.event.id),
      );
      setExpanded((ids) => new Set([...ids, latest.event.id]));
      // A folded interval can become a newer gap, the target, and an older gap.
      setLimit((current) => Math.max(current, rowIndex + 3));
    }
    requestAnimationFrame(() => {
      if (latest) revealRow(latest.event.id, false);
      revealLane(topology.lanes.get(branchId) ?? 0);
    });
  }
  function rowKeyboard(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index;
    if (event.key === "ArrowDown") next++;
    else if (event.key === "ArrowUp") next--;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = graph.rows.length - 1;
    else if (event.key === "ArrowRight" && graph.rows[index].type === "event") {
      event.preventDefault();
      const id = graph.rows[index].id;
      setLimit(visibleLimit);
      setExpanded((ids) => new Set([...ids, id]));
      setSelectedId(id);
      requestAnimationFrame(() => inspectorHeadingRef.current?.focus());
      return;
    } else if (event.key === "Escape") {
      closeInspector();
      return;
    } else return;
    event.preventDefault();
    revealRow(graph.rows[Math.max(0, Math.min(next, graph.rows.length - 1))].id);
  }

  return (
    <section className={`task-evolution-graph${compact ? " is-compact" : ""}`} aria-labelledby={headingId}>
      <header className="task-evolution-graph-heading">
        <div className="task-evolution-graph-title">
          <h2 id={headingId}>演进记录</h2>
          <span className="task-evolution-graph-count">{evolution.events.length} 条记录</span>
        </div>
        <div className="task-evolution-graph-toolbar">
          {evolution.branches.length ? (
            <label title="突出分支">
              <GitBranch size={14} aria-hidden="true" />
              <select
                aria-label="突出分支"
                value={focusedBranch}
                onChange={(event) => emphasizeBranch(event.target.value)}
              >
                <option value="">全部分支</option>
                {evolution.branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.title}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <button
            type="button"
            className="task-evolution-graph-view-button"
            aria-label={showAll ? "只看关键记录" : `查看全部 ${evolution.events.length} 条记录`}
            title={showAll ? "只看关键记录" : "查看全部记录"}
            aria-pressed={showAll}
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? <List size={16} aria-hidden="true" /> : <ListFilter size={16} aria-hidden="true" />}
            <span>{showAll ? "只看关键" : "查看全部"}</span>
          </button>
        </div>
      </header>
      <div
        ref={scrollRef}
        className="task-evolution-graph-scroll"
        role="group"
        tabIndex={0}
        aria-label="任务演进图与记录"
        data-lenis-prevent-wheel="true"
      >
        <div
          className="task-evolution-graph-table"
          style={
            { "--graph-width": `${graph.width}px`, "--graph-row-height": `${EVOLUTION_ROW_HEIGHT}px` } as CSSProperties
          }
        >
          <div className="task-evolution-graph-columns" ref={columnHeadRef} aria-hidden="true">
            <span className="task-evolution-graph-track-heading">
              <span>
                <GitFork size={14} />
                {topology.laneCount > 1 ? <span>走线</span> : null}
              </span>
            </span>
            <span className="task-evolution-graph-event-heading">
              <span>事件</span>
              <span className="task-evolution-graph-order">最新在前</span>
            </span>
          </div>
          <div className="task-evolution-graph-body">
            <EvolutionGraphPlot
              graph={graph}
              guideId={guideId}
              selectedId={selectedId}
              latestEventId={latestEventId}
              highlighted={highlighted}
              colorForBranch={colorForBranch}
              colorForNode={colorForNode}
            />
            <ol className="task-evolution-graph-rows">
              {graph.rows.map((row, index) => {
                if (row.type === "gap")
                  return (
                    <li key={row.id} className="task-evolution-graph-row is-gap">
                      <button
                        type="button"
                        aria-label={`展开 ${row.eventIds.length} 条进展与步骤记录`}
                        ref={(element) => {
                          if (element) rowRefs.current.set(row.id, element);
                          else rowRefs.current.delete(row.id);
                        }}
                        onKeyDown={(event) => rowKeyboard(event, index)}
                        onClick={() => {
                          setExpanded((ids) => new Set([...ids, ...row.eventIds]));
                          requestAnimationFrame(() => revealRow(row.eventIds.at(-1)!));
                        }}
                      >
                        <span className="task-evolution-graph-record">
                          <span className="task-evolution-graph-gap">
                            <ChevronDown size={14} aria-hidden="true" />
                            展开 {row.eventIds.length} 条进展与步骤
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                const { node } = row;
                const { label, detail, branch, adoption } = describeEvolutionEvent(evolution, node.event);
                const fromBranch = node.marker === "merge" && branch;
                const source = node.main
                  ? node.marker === "merge"
                    ? `主线 · 成果汇入${branch ? ` · ${branch.title}` : ""}`
                    : "主线"
                  : (branch?.title ?? "探索分支");
                return (
                  <li
                    key={row.id}
                    className={`task-evolution-graph-row${selectedId === row.id ? " is-selected" : ""}${dim(node.branchId) ? " is-dimmed" : ""}${focusedBranch && node.branchId === focusedBranch ? " is-branch-focused" : ""}`}
                    style={
                      {
                        "--node-color": colorForNode(node),
                      } as CSSProperties
                    }
                  >
                    <button
                      type="button"
                      aria-label={`${label} ${source}${detail ? ` · ${detail}` : ""}${adoption?.withdrawnBy ? " · 已撤回" : ""} ${formatDateTime(node.event.occurredAt)} · 版本 ${node.event.revision}`}
                      aria-expanded={selectedId === row.id}
                      aria-controls={selectedId === row.id ? inspectorId : undefined}
                      title={`${label} · ${source}${detail ? ` · ${detail}` : ""}`}
                      ref={(element) => {
                        if (element) rowRefs.current.set(row.id, element);
                        else rowRefs.current.delete(row.id);
                      }}
                      onClick={() => selectEvent(row.id)}
                      onFocus={() => revealLane(node.lane)}
                      onKeyDown={(event) => rowKeyboard(event, index)}
                      onMouseEnter={() => setHoveredBranch(node.branchId)}
                      onMouseLeave={() => setHoveredBranch(undefined)}
                    >
                      <span className="task-evolution-graph-record">
                        <span className="task-evolution-graph-copy">
                          <span className="task-evolution-graph-summary">
                            <strong>{detail || label}</strong>
                            {adoption?.withdrawnBy ? (
                              <small className="task-evolution-graph-withdrawn">已撤回</small>
                            ) : null}
                            <span className="task-evolution-graph-revision" aria-hidden="true">
                              #{node.event.revision}
                            </span>
                          </span>
                          <span className="task-evolution-graph-meta">
                            {detail ? <span className="task-evolution-graph-kind">{label}</span> : null}
                            <span className="task-evolution-graph-source">
                              {fromBranch ? (
                                <>
                                  <span className="task-evolution-graph-source-name">{fromBranch.title}</span>
                                  <ArrowRight size={11} aria-hidden="true" />
                                  <span>主线</span>
                                </>
                              ) : (
                                <span className="task-evolution-graph-source-name">{source}</span>
                              )}
                            </span>
                            <time dateTime={node.event.occurredAt}>{formatDateTime(node.event.occurredAt)}</time>
                          </span>
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </div>
      {!compact || canScrollBranches || graph.remaining > 0 ? (
        <div className="task-evolution-graph-footer">
          {!compact ? (
            <EvolutionGraphLegend
              forks={evolution.branches.length > 0}
              results={evolution.results.length > 0}
              merges={evolution.adoptions.length > 0}
              withdrawals={evolution.adoptions.some((adoption) => adoption.withdrawnBy)}
            />
          ) : null}
          <div className="task-evolution-graph-footer-tools">
            {canScrollBranches ? (
              <>
                <button
                  type="button"
                  disabled={branchScroll === "start"}
                  onClick={() => scrollRef.current?.scrollTo({ left: 0 })}
                >
                  <ArrowLeftToLine size={14} aria-hidden="true" />
                  回到主线
                </button>
                <button
                  type="button"
                  disabled={branchScroll === "end"}
                  onClick={() => scrollRef.current?.scrollBy({ left: EVOLUTION_LANE_WIDTH * 3 })}
                >
                  向右看分支
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              </>
            ) : null}
            {graph.remaining ? (
              <button
                type="button"
                aria-label={`加载更早记录（还有 ${graph.remaining} 行）`}
                onClick={() => {
                  const nextRow = allRows[graph.rows.length]?.id;
                  setLimit(visibleLimit + EVOLUTION_PAGE_SIZE);
                  requestAnimationFrame(() => {
                    if (nextRow) {
                      revealRow(nextRow);
                    }
                  });
                }}
              >
                <ChevronsDown size={14} aria-hidden="true" />
                更早记录
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {selected && selectedDetails ? (
        <section
          className="task-evolution-graph-inspector"
          id={inspectorId}
          aria-label="节点详情"
          aria-live="polite"
          style={{ "--node-color": colorForNode(selected) } as CSSProperties}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              closeInspector();
            }
          }}
        >
          <header>
            <div className="task-evolution-inspector-title">
              <h3 ref={inspectorHeadingRef} tabIndex={-1}>
                {selectedDetails.label}
              </h3>
              <span className="task-evolution-graph-revision" aria-label={`版本 ${selected.event.revision}`}>
                #{selected.event.revision}
              </span>
            </div>
            <div className="task-evolution-graph-inspector-tools">
              {!compact ? (
                <>
                  <button
                    type="button"
                    className="task-evolution-graph-icon-button"
                    aria-label="较新一条记录"
                    title="较新一条记录"
                    disabled={selectedIndex <= 0}
                    onClick={() => locateEvent(navigableRows[selectedIndex - 1].id, false)}
                  >
                    <ArrowUp size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="task-evolution-graph-icon-button"
                    aria-label="较早一条记录"
                    title="较早一条记录"
                    disabled={selectedIndex < 0 || selectedIndex === navigableRows.length - 1}
                    onClick={() => locateEvent(navigableRows[selectedIndex + 1].id, false)}
                  >
                    <ArrowDown size={16} aria-hidden="true" />
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className="task-evolution-graph-icon-button"
                onClick={closeInspector}
                aria-label="关闭节点详情"
                title="关闭"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </header>
          <time dateTime={selected.event.occurredAt}>{formatDateTime(selected.event.occurredAt)}</time>
          {sourceNode ? (
            <div className="task-evolution-graph-provenance" role="group" aria-label="来源结论">
              <GitMerge size={18} aria-hidden="true" />
              <div className="task-evolution-graph-provenance-copy">
                <strong>来源结论</strong>
                <span>
                  {selectedDetails.branch?.title ? `${selectedDetails.branch.title} · ` : ""}#
                  {sourceNode.event.revision}
                </span>
                {sourceResult?.summary ? <p>{sourceResult.summary}</p> : null}
              </div>
              <button
                type="button"
                className="task-evolution-graph-locate-source"
                onClick={() => locateEvent(sourceNode.event.id)}
              >
                <Crosshair size={15} aria-hidden="true" />
                定位来源结论
              </button>
            </div>
          ) : null}
          <TaskEvolutionEventDetails evolution={evolution} event={selected.event} showBranch={!sourceNode} />
          <div className="task-evolution-actions">
            {compact ? (
              <Link
                href={buildTaskEvolutionHref(evolution.taskId, {
                  eventId: selected.event.id,
                  branchId: selected.event.branchId,
                })}
              >
                在详情中查看
              </Link>
            ) : null}
            {selected.event.command?.action.type === "withdraw_adoption" ? (
              <button
                type="button"
                onClick={() => {
                  const action = selected.event.command!.action;
                  if (action.type === "withdraw_adoption") locateEvent(action.adoptionId);
                }}
              >
                定位原采纳
              </button>
            ) : null}
            {selectedDetails.branch && onSelectBranch ? (
              <button
                type="button"
                disabled={actionsDisabled}
                onClick={() => onSelectBranch(selectedDetails.branch!.id)}
              >
                查看来源分支
              </button>
            ) : null}
            {selectedDetails.adoption &&
            !selectedDetails.adoption.withdrawnBy &&
            evolution.status !== "done" &&
            onWithdraw ? (
              <button type="button" disabled={actionsDisabled} onClick={() => onWithdraw(selectedDetails.adoption!.id)}>
                撤回此次采纳
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
    </section>
  );
}
