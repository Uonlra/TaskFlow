"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronsDown,
  GitBranch,
  List,
  ListFilter,
  Maximize,
  X,
} from "lucide-react";
import type { ExplorationBranch, TaskEvolution } from "@/features/tasks/types/task-evolution.types";
import {
  buildEvolutionGraph,
  buildEvolutionGraphRows,
  compactEvolutionRows,
  projectEvolutionGraph,
  EVOLUTION_ROW_HEIGHT,
  EVOLUTION_HEADER_HEIGHT,
  evolutionLaneWidth,
  type EvolutionGraphNode,
  EVOLUTION_PAGE_SIZE,
} from "@/features/tasks/utils/task-evolution-graph";
import { describeEvolutionEvent } from "@/features/tasks/utils/task-evolution-presentation";
import { TaskEvolutionEventDetails } from "./task-evolution-event-details";
import { formatDateTime } from "./task-detail-sections";
import { buildTaskEvolutionHref } from "@/features/tasks/utils/task-evolution-navigation";
import { RailLabels, TaskEvolutionRails } from "./task-evolution-rails";
import { TaskEvolutionCanvas } from "./task-evolution-canvas";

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
  const [canvasOpen, setCanvasOpen] = useState(false);
  const canvasButton = useRef<HTMLButtonElement>(null);
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(initialEventId ? [initialEventId] : []));
  const [limit, setLimit] = useState(compact ? 5 : EVOLUTION_PAGE_SIZE);
  const [focusedBranch, setFocusedBranch] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string>();
  const [hoveredLane, setHoveredLane] = useState<string>();
  const [returnAdoptionId, setReturnAdoptionId] = useState<string>();
  const [containerWidth, setContainerWidth] = useState(640);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const scrollRef = useRef<HTMLDivElement>(null);
  const initialFocusRef = useRef<string | undefined>(undefined);
  const headingId = useId();
  const mainOption = useId();
  const inspectorId = useId();
  const inspectorHeadingRef = useRef<HTMLHeadingElement>(null);
  const topology = useMemo(() => buildEvolutionGraph(evolution), [evolution]);
  const laneWidth = evolutionLaneWidth(containerWidth, topology.laneCount);
  const rowHeight = compact ? 50 : containerWidth < 510 ? 62 : EVOLUTION_ROW_HEIGHT;
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setContainerWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(scroll);
    return () => observer.disconnect();
  }, []);
  const { lanes, colors, versions } = useMemo(() => {
    const lanes = Array.from({ length: topology.laneCount }, () => [] as ExplorationBranch[]);
    const colors = new Map<string, string>();
    evolution.branches.forEach((branch, index) => {
      lanes[topology.lanes.get(branch.id)!].push(branch);
      const tone = `var(--evolution-branch-${index % 5})`;
      colors.set(
        branch.id,
        branch.status === "paused" || branch.status === "ended"
          ? `color-mix(in srgb, ${tone} 72%, var(--muted))`
          : tone,
      );
    });
    const counts = new Map<string, number>();
    const versions = new Map<string, number>();
    for (const result of evolution.results) {
      const version = (counts.get(result.branchId) ?? 0) + 1;
      counts.set(result.branchId, version);
      versions.set(result.id, version);
    }
    return { lanes, colors, versions };
  }, [evolution, topology]);
  const color = useCallback((id?: string) => colors.get(id ?? "") ?? "var(--primary)", [colors]);
  const latestEventId = topology.nodes.at(-1)?.event.id;
  const allRows = useMemo(() => {
    const visible = new Set(expanded);
    if (latestEventId) visible.add(latestEventId);
    const rows = buildEvolutionGraphRows(topology, showAll, visible);
    return compact ? compactEvolutionRows(rows) : rows;
  }, [topology, showAll, expanded, compact, latestEventId]);
  const selected = topology.nodes.find((node) => node.event.id === selectedId);
  const selectedDetails = selected ? describeEvolutionEvent(evolution, selected.event) : undefined;
  const selectedAction = selected?.event.command?.action;
  const trace =
    selectedDetails?.adoption ??
    evolution.adoptions.find((item) =>
      selectedAction?.type === "withdraw_adoption"
        ? item.id === selectedAction.adoptionId
        : item.id === returnAdoptionId && item.resultId === selectedId,
    );
  const sourceResult = trace && evolution.results.find((item) => item.id === trace.resultId);
  const sourceAdoptions =
    selected?.marker === "result" ? evolution.adoptions.filter((item) => item.resultId === selectedId) : [];
  // Include a nearby source across the page boundary without mounting an entire long history.
  const selectedRow = allRows.findIndex((row) => row.type === "event" && row.id === selectedId);
  const sourceRow = trace ? allRows.findIndex((row) => row.id === trace.resultId) : -1;
  const visibleLimit = Math.max(limit, selectedRow + 1, sourceRow - selectedRow < 12 ? sourceRow + 1 : 0);
  const graph = useMemo(
    () => projectEvolutionGraph(topology, allRows, visibleLimit, laneWidth, rowHeight),
    [topology, allRows, visibleLimit, laneWidth, rowHeight],
  );
  const previousRows = useRef(graph.rows);
  const previousRevision = useRef(evolution.revision);
  useLayoutEffect(() => {
    const oldRows = previousRows.current;
    const oldRevision = previousRevision.current;
    previousRows.current = graph.rows;
    previousRevision.current = evolution.revision;
    // Width measurements on first paint must align instantly with the labels.
    // Only animate changes to the history itself.
    const rearranged = graph.rows.some((row, index) => oldRows[index]?.id !== row.id);
    scrollRef.current?.classList.toggle("is-reflowing", rearranged);
    if (oldRows === graph.rows || !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    const positions = new Map(oldRows.map((row, index) => [row.id, index]));
    graph.rows.forEach((row, index) => {
      const oldIndex = positions.get(row.id);
      if (oldIndex === index) return;
      const copy = rowRefs.current.get(row.id)?.querySelector(".task-evolution-graph-copy");
      if (oldIndex === undefined) {
        copy?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
      } else {
        const delta = (oldIndex - index) * rowHeight;
        copy?.animate?.([{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }], {
          duration: 280,
          easing: "ease-out",
        });
      }
    });
    scrollRef.current?.querySelectorAll<SVGGElement>("[data-event-node]").forEach((node) => {
      if (!positions.has(node.dataset.eventNode ?? "")) {
        node.querySelector(".task-tree-mark")?.animate?.(
          [
            { transform: "scale(.45)", opacity: 0 },
            { transform: "scale(1)", opacity: 1 },
          ],
          { duration: 220, easing: "ease-out" },
        );
      }
    });
    if (oldRevision >= evolution.revision) return;
    const added = new Set(
      topology.nodes.filter((item) => item.event.revision > oldRevision).map((item) => item.event.id),
    );
    scrollRef.current?.querySelectorAll<SVGPathElement>("path[data-edge-kind]").forEach((path) => {
      const edge = path.dataset;
      if (!added.has(edge.targetEvent ?? "") && !(edge.edgeKind === "fork" && added.has(edge.sourceEvent ?? "")))
        return;
      if (!path.animate || !path.getTotalLength) return;
      const length = path.getTotalLength();
      path.animate(
        [
          { strokeDasharray: `${length} ${length}`, strokeDashoffset: length },
          { strokeDasharray: `${length} ${length}`, strokeDashoffset: 0 },
        ],
        { duration: edge.edgeKind === "merge" ? 450 : edge.edgeKind === "fork" ? 350 : 250, easing: "ease-out" },
      );
    });
  }, [graph.rows, evolution.revision, topology, rowHeight]);
  // Keep both ends of short traces on screen after the inspector changes the
  // viewport height, including when rotating a phone or resizing the workbench.
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || !trace || !selectedId) return;
    const fitTrace = () => {
      const viewport = scroll.clientHeight - EVOLUTION_HEADER_HEIGHT;
      const first = Math.min(
        selectedRow,
        allRows.findIndex((row) => row.id === trace.id),
      );
      const last = Math.max(selectedRow, sourceRow);
      const fits = first >= 0 && (last - first + 1) * rowHeight <= viewport;
      const start = (fits ? first : selectedRow) * rowHeight;
      const end = ((fits ? last : selectedRow) + 1) * rowHeight;
      if (start < scroll.scrollTop) scroll.scrollTop = start;
      else if (end > scroll.scrollTop + viewport) scroll.scrollTop = end - viewport;
    };
    fitTrace();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fitTrace);
    observer.observe(scroll);
    return () => observer.disconnect();
  }, [allRows, selectedId, selectedRow, sourceRow, trace, rowHeight]);
  const navigableRows = allRows.filter((row) => row.type === "event");
  const selectedIndex = navigableRows.findIndex((row) => row.id === selectedId);
  const revealLane = useCallback(
    (lane: number) => {
      const scroll = scrollRef.current;
      const record = scroll?.querySelector<HTMLElement>(".task-evolution-graph-record");
      if (!scroll || !record || !scroll.querySelector("svg")?.getClientRects().length) return;
      const available = record.getBoundingClientRect().left - scroll.getBoundingClientRect().left - scroll.clientLeft;
      const x = (lane + 0.5) * laneWidth;
      if (x - scroll.scrollLeft < 14 || x - scroll.scrollLeft > available - 14)
        scroll.scrollLeft = Math.max(0, x - available / 2);
    },
    [laneWidth],
  );
  const revealRow = useCallback(
    (id: string, focus = true) => {
      const row = rowRefs.current.get(id);
      if (focus) row?.focus({ preventScroll: true });
      // Inspector navigation should scroll the list without moving the page
      // away from the controls the user is operating.
      const scroll = scrollRef.current;
      if (row && scroll) {
        const bounds = row.getBoundingClientRect();
        const viewport = scroll.getBoundingClientRect().top + scroll.clientTop;
        const top = viewport + EVOLUTION_HEADER_HEIGHT;
        const bottom = viewport + scroll.clientHeight;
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
  const hovered = topology.nodes.find((node) => node.event.id === hoveredId);
  const highlighted = selected ? (selected.branchId ?? "") : (focusedBranch ?? hoveredLane ?? hovered?.branchId);
  const activeLabel = highlighted === "" ? "主线" : evolution.branches.find((item) => item.id === highlighted)?.title;
  function dim(node: EvolutionGraphNode) {
    if (trace) return ![trace.id, trace.resultId, trace.withdrawnBy].includes(node.event.id);
    if (highlighted === "") return !node.main;
    return highlighted !== undefined && node.branchId !== highlighted;
  }

  function closeInspector() {
    setReturnAdoptionId(undefined);
    setLimit(visibleLimit);
    setSelectedId(null);
    if (selectedId) revealRow(selectedId);
  }

  function selectEvent(id: string) {
    if (id === selectedId) {
      closeInspector();
      return;
    }
    setReturnAdoptionId(undefined);
    setLimit(visibleLimit);
    setExpanded((ids) => new Set([...ids, id]));
    setSelectedId(id);
    requestAnimationFrame(() => revealRow(id, false));
  }
  function locateEvent(id: string, focus = true, fromAdoption?: string) {
    const rowIndex = allRows.findIndex((row) => (row.type === "event" ? row.id === id : row.eventIds.includes(id)));
    if (rowIndex < 0) return;
    setReturnAdoptionId(fromAdoption);
    setExpanded((ids) => new Set([...ids, id]));
    setLimit((current) => Math.max(current, rowIndex + EVOLUTION_PAGE_SIZE));
    setSelectedId(id);
    requestAnimationFrame(() => revealRow(id, focus));
  }
  function emphasizeBranch(branchId: string | null) {
    setLimit(visibleLimit);
    setSelectedId(null);
    setReturnAdoptionId(undefined);
    setFocusedBranch(branchId);
    if (branchId === null) {
      if (scrollRef.current) scrollRef.current.scrollLeft = 0;
      return;
    }
    const latest = topology.nodes.filter((node) => (branchId ? node.branchId === branchId : node.main)).at(-1);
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
      setReturnAdoptionId(undefined);
      setLimit(visibleLimit);
      setExpanded((ids) => new Set([...ids, id]));
      setSelectedId(id);
      requestAnimationFrame(() => inspectorHeadingRef.current?.focus());
      return;
    } else if (event.key === "Escape") {
      if (selectedId) closeInspector();
      else emphasizeBranch(null);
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
          <span className="task-evolution-graph-count">
            {evolution.events.length}
            <span className="visually-hidden"> 条记录</span>
          </span>
        </div>
        <div className="task-evolution-graph-toolbar">
          <button
            ref={canvasButton}
            type="button"
            className="task-tree-mode"
            aria-haspopup="dialog"
            onClick={() => setCanvasOpen(true)}
          >
            <Maximize size={15} aria-hidden="true" /> 展开演进图
          </button>
          {evolution.branches.length ? (
            <label title="突出分支">
              <GitBranch size={14} aria-hidden="true" />
              <select
                aria-label="突出分支"
                value={focusedBranch === "" ? mainOption : (focusedBranch ?? "")}
                onChange={(event) =>
                  emphasizeBranch(event.target.value === mainOption ? "" : event.target.value || null)
                }
              >
                <option value="">全部分支</option>
                <option value={mainOption}>主线</option>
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
            className="task-tree-mode"
            aria-label={showAll ? "只看关键记录" : `查看全部 ${evolution.events.length} 条记录`}
            title={showAll ? "只看关键记录" : "查看全部记录"}
            aria-pressed={showAll}
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? <List size={16} aria-hidden="true" /> : <ListFilter size={16} aria-hidden="true" />}
            {showAll ? "全部记录" : "关键记录"}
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
            {
              "--graph-width": `${graph.width}px`,
              "--graph-row-height": `${rowHeight}px`,
              "--tree-header-height": `${EVOLUTION_HEADER_HEIGHT}px`,
              "--tree-lane-width": `${laneWidth}px`,
            } as CSSProperties
          }
        >
          <RailLabels
            lanes={lanes}
            focus={focusedBranch}
            emphasize={emphasizeBranch}
            color={color}
            activeLabel={activeLabel}
          />
          <TaskEvolutionRails
            graph={graph}
            laneWidth={laneWidth}
            color={color}
            dim={dim}
            latestId={latestEventId}
            selectedId={selectedId}
            hoveredId={hoveredId}
            highlight={highlighted}
            traceId={trace ? `merge:${trace.id}` : undefined}
            tracingBack={trace?.resultId === selectedId}
            onHoverLane={setHoveredLane}
            onHoverNode={setHoveredId}
            onSelectLane={(id) => emphasizeBranch(focusedBranch === id ? null : id)}
            onSelectNode={(id) => {
              rowRefs.current.get(id)?.focus({ preventScroll: true });
              selectEvent(id);
            }}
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
              const version = versions.get(adoption?.resultId ?? row.id);
              const dimmed = dim(node);
              const focused = (focusedBranch !== null || selected) && !dimmed;
              const source = node.main
                ? node.marker === "merge"
                  ? `主线 · 成果汇入${branch ? ` · ${branch.title}` : ""}`
                  : "主线"
                : (branch?.title ?? "探索分支");
              return (
                <li
                  key={row.id}
                  className={`task-evolution-graph-row${selectedId === row.id ? " is-selected" : ""}${dimmed ? " is-dimmed" : ""}${focused ? " is-branch-focused" : ""}`}
                  style={{ "--node-color": color(node.branchId) } as CSSProperties}
                >
                  <button
                    type="button"
                    aria-label={`${label} ${source}${detail ? ` · ${detail}` : ""}${version ? ` · 结论 V${version}` : ""}${adoption?.withdrawnBy ? " · 已撤回" : ""} ${formatDateTime(node.event.occurredAt)}`}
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
                    onMouseEnter={() => setHoveredId(row.id)}
                    onMouseLeave={() => setHoveredId(undefined)}
                  >
                    <span className="task-evolution-graph-record">
                      <span className="task-evolution-graph-copy">
                        <strong>
                          {row.id === latestEventId && <span className="task-tree-latest">最新</span>}
                          {detail || label}
                          {adoption?.withdrawnBy ? <small> · 已撤回</small> : null}
                        </strong>
                        <span className="task-evolution-graph-meta">
                          {detail ? (
                            <span className="task-evolution-graph-kind">
                              {row.id === trace?.resultId ? "采纳来源" : label}
                            </span>
                          ) : null}
                          <span className="task-evolution-graph-source">
                            {node.marker === "merge" && branch ? (
                              <>
                                {branch.title}
                                <ArrowRight size={11} aria-hidden="true" />
                                主线
                              </>
                            ) : node.marker === "fork" ? (
                              "从主线分出"
                            ) : (
                              source
                            )}
                          </span>
                          {version && <b className="task-tree-version">V{version}</b>}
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
      {graph.remaining ? (
        <div className="task-evolution-graph-footer">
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
        </div>
      ) : null}
      {selected && selectedDetails ? (
        <section
          className="task-evolution-graph-inspector"
          id={inspectorId}
          aria-label="节点详情"
          aria-live="polite"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              closeInspector();
            }
          }}
        >
          <header>
            <div
              className="task-tree-detail-title"
              style={{ "--node-color": color(selected.branchId) } as CSSProperties}
            >
              <h3 ref={inspectorHeadingRef} tabIndex={-1}>
                {selectedDetails.label}
                {selected.marker === "result" && versions.has(selected.event.id)
                  ? ` · V${versions.get(selected.event.id)}`
                  : ""}
              </h3>
              <time dateTime={selected.event.occurredAt}>{formatDateTime(selected.event.occurredAt)}</time>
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
          {trace && sourceResult && (
            <div
              className="task-tree-decision"
              style={{ "--node-color": color(trace.branchId) } as CSSProperties}
              role="group"
              aria-label="来源结论"
            >
              <div>
                <strong>
                  {selectedDetails.branch?.title} · 结论 V{versions.get(sourceResult.id)} → 主线
                  {trace.withdrawnBy ? " · 已撤回" : ""}
                </strong>
                {selected.event.id !== sourceResult.id && <p>{sourceResult.summary}</p>}
                <p>采纳理由：{trace.reason}</p>
              </div>
              {selected.event.id === sourceResult.id ? (
                <button type="button" onClick={() => locateEvent(trace.id)}>
                  返回采纳记录
                </button>
              ) : (
                <button type="button" onClick={() => locateEvent(sourceResult.id, true, trace.id)}>
                  定位来源结论
                </button>
              )}
            </div>
          )}
          <TaskEvolutionEventDetails
            evolution={evolution}
            event={selected.event}
            hasDecisionSummary={Boolean(sourceResult)}
          />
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
            {trace?.withdrawnBy && selected.event.id !== trace.withdrawnBy && (
              <button type="button" onClick={() => locateEvent(trace.withdrawnBy!)}>
                查看撤回记录
              </button>
            )}
            {sourceAdoptions.map((item, index) =>
              item.id === trace?.id ? null : (
                <button type="button" key={item.id} title={item.reason} onClick={() => locateEvent(item.id)}>
                  查看采纳记录{sourceAdoptions.length > 1 ? ` ${index + 1}` : ""}
                  {item.withdrawnBy ? "（已撤回）" : ""}
                </button>
              ),
            )}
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
      {canvasOpen && (
        <TaskEvolutionCanvas
          evolution={evolution}
          topology={topology}
          lanes={lanes}
          color={color}
          versions={versions}
          initialEventId={selectedId}
          initialBranch={focusedBranch}
          onClose={() => {
            setCanvasOpen(false);
            requestAnimationFrame(() => canvasButton.current?.focus());
          }}
        />
      )}
    </section>
  );
}
