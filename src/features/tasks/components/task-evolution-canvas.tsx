import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { Crosshair, GitBranch, Map as MapIcon, Maximize, Minus, Plus, Scan, X } from "lucide-react";
import type { ExplorationBranch, TaskEvolution } from "@/features/tasks/types/task-evolution.types";
import {
  buildEvolutionGraphRows,
  projectEvolutionGraph,
  type EvolutionGraphNode,
  type EvolutionGraphTopology,
} from "@/features/tasks/utils/task-evolution-graph";
import { describeEvolutionEvent } from "@/features/tasks/utils/task-evolution-presentation";
import { formatDateTime } from "./task-detail-sections";
import { TaskEvolutionEventDetails } from "./task-evolution-event-details";
import { TaskEvolutionRails } from "./task-evolution-rails";
import { useTaskEvolutionCamera } from "./task-evolution-camera";
import { OverviewPaths, TaskEvolutionOverview } from "./task-evolution-overview";
import { canvasRowWindow } from "@/features/tasks/utils/task-evolution-overview";
import { MatchText, TaskEvolutionSearch, useEvolutionSearch } from "./task-evolution-search";
import type { EvolutionMatch } from "@/features/tasks/utils/task-evolution-search";

const narrowQuery = "(max-width: 700px)";
function subscribeToWidth(update: () => void) {
  const media = window.matchMedia(narrowQuery);
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
}
function narrowViewport() {
  return window.matchMedia(narrowQuery).matches;
}

type CanvasProps = {
  evolution: TaskEvolution;
  topology: EvolutionGraphTopology;
  lanes: ExplorationBranch[][];
  color: (id?: string) => string;
  versions: ReadonlyMap<string, number>;
  initialEventId: string | null;
  initialBranch: string | null;
  onClose: () => void;
};

export function TaskEvolutionCanvas({
  evolution,
  topology,
  lanes,
  color,
  versions,
  initialEventId,
  initialBranch,
  onClose,
}: CanvasProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const narrow = useSyncExternalStore(subscribeToWidth, narrowViewport, () => false);
  const wide = topology.laneCount > 4;
  const sparse = !wide && topology.nodes.length <= 4;
  const laneWidth = narrow
    ? Math.max(wide ? 34 : 48, Math.floor(156 / topology.laneCount))
    : wide
      ? 80
      : Math.min(232, Math.floor(494 / topology.laneCount));
  const recordWidth = narrow ? 212 : 388;
  const rowHeight = sparse ? Math.round((narrow ? 298 : 374) / topology.nodes.length) : narrow ? 80 : 84;
  const titleId = useId();
  const mainOption = useId();
  const search = useEvolutionSearch(evolution, topology.nodes);
  const beforeSearch = useRef<{ x: number; y: number; scale: number } | null>(null);
  const [inspectedId, setSelectedId] = useState(initialEventId);
  // Preview in the existing inspector, without opening a panel or changing
  // viewport size for readers who are searching the full-width map.
  const matchId = search.current?.node.event.id;
  const selectedId = inspectedId && matchId ? matchId : inspectedId;
  const [showMap, setShowMap] = useState(false);
  const mapId = useId();
  const [focus, setFocus] = useState(initialBranch);
  const [hovered, setHovered] = useState<string>();
  const [hoveredLane, setHoveredLane] = useState<string>();
  const [returnAdoption, setReturnAdoption] = useState<string>();

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  useEffect(() => {
    const page = document.documentElement;
    const overflow = page.style.overflow;
    page.style.overflow = "hidden";
    return () => {
      page.style.overflow = overflow;
    };
  }, []);

  const { graph, rows, records, rowsById, dates } = useMemo(() => {
    const rows = buildEvolutionGraphRows(topology, true, new Set());
    const records = rows.flatMap((row) =>
      row.type === "event"
        ? [
            {
              node: row.node,
              ...describeEvolutionEvent(evolution, row.node.event),
              time: formatDateTime(row.node.event.occurredAt),
            },
          ]
        : [],
    );
    const dates = new Map<string, string>();
    records.forEach(({ node, time }) => {
      const date = time.split(" ")[0];
      if (!dates.has(date)) dates.set(date, node.event.id);
    });
    return {
      rows,
      records,
      dates,
      rowsById: new Map(records.map((record, index) => [record.node.event.id, index])),
      graph: projectEvolutionGraph(topology, rows, rows.length, laneWidth, rowHeight, sparse ? 18 : 10),
    };
  }, [evolution, topology, laneWidth, rowHeight, sparse]);

  const selectedIndex = rowsById.get(selectedId ?? "");
  const selected = selectedIndex === undefined ? undefined : records[selectedIndex];
  const action = selected?.node.event.command?.action;
  const trace =
    selected?.adoption ??
    evolution.adoptions.find((item) =>
      action?.type === "withdraw_adoption"
        ? item.id === action.adoptionId
        : item.id === returnAdoption && item.resultId === selectedId,
    );
  const relatedAdoptions =
    selected?.node.marker === "result" ? evolution.adoptions.filter((item) => item.resultId === selectedId) : [];
  const result = trace && evolution.results.find((item) => item.id === trace.resultId);
  const hoverIndex = rowsById.get(hovered ?? "");
  const highlight = search.current
    ? (search.current.node.branchId ?? "")
    : selected
      ? (selected.node.branchId ?? "")
      : (focus ?? hoveredLane ?? (hoverIndex === undefined ? undefined : (records[hoverIndex].node.branchId ?? "")));
  const dim = useCallback(
    (node: EvolutionGraphNode) => {
      if (matchId) return !search.byId.has(node.event.id);
      if (trace) return ![trace.id, trace.resultId, trace.withdrawnBy].includes(node.event.id);
      if (highlight === "") return !node.main;
      return highlight !== undefined && node.branchId !== highlight;
    },
    [highlight, trace, matchId, search.byId],
  );
  const stage = { width: graph.width + recordWidth, height: Math.max(graph.height, rowHeight) };
  const latestLaneX = ((records[0]?.node.lane ?? 0) + 0.5) * laneWidth;
  const initialIndex =
    selectedIndex ??
    (focus === null ? -1 : records.findIndex(({ node }) => (focus === "" ? node.main : node.branchId === focus)));
  const {
    viewport,
    size,
    camera,
    moving,
    dragging,
    center,
    fit,
    latest,
    zoom,
    pan,
    pointerDown,
    pointerMove,
    pointerEnd,
    suppressDragClick,
  } = useTaskEvolutionCamera(
    stage,
    latestLaneX + Math.min(stage.width - latestLaneX, 384) / 2,
    initialIndex < 0
      ? undefined
      : {
          x: (records[initialIndex].node.lane + 0.5) * laneWidth + recordWidth / 3,
          y: (initialIndex + 0.5) * rowHeight,
        },
    wide,
  );

  const select = useCallback((id: string) => {
    setReturnAdoption(undefined);
    setSelectedId(id);
  }, []);

  // Keep both halves visible whenever possible. On a narrower stage the
  // keyboard and search need the text, while a branch jump needs its rail.
  const zoomToRow = useCallback(
    (index: number, target?: number | "record") => {
      const element = viewport.current;
      if (!element) return;
      const available = element.clientWidth - (narrow ? 24 : 80);
      const laneCenter = ((typeof target === "number" ? target : records[index].node.lane) + 0.5) * laneWidth;
      const preferText = target === "record" || (target === undefined && matchId);
      const fits = stage.width * 0.78 <= available;
      const scale = fits
        ? Math.min(1.15, available / stage.width)
        : preferText
          ? Math.min(1, Math.max(0.74, available / (stage.width - laneCenter + laneWidth / 2)))
          : Math.min(1, available / (recordWidth + 48));
      const rightEdge = stage.width - available / scale / 2;
      const targetX = fits
        ? stage.width / 2
        : preferText
          ? rightEdge
          : Math.min(rightEdge, laneCenter + available / scale / 2 - laneWidth / 2);
      center({ x: targetX, y: (index + 0.5) * rowHeight }, scale);
    },
    [center, viewport, narrow, records, stage.width, rowHeight, recordWidth, laneWidth, matchId],
  );

  useLayoutEffect(() => {
    const index = matchId ? rowsById.get(matchId) : undefined;
    if (index !== undefined) {
      zoomToRow(index);
      return;
    }
    if (beforeSearch.current) {
      center(beforeSearch.current, beforeSearch.current.scale);
      if (!search.open) beforeSearch.current = null;
    }
  }, [matchId, rowsById, zoomToRow, search.open, center]);

  function locate(id: string, adoptionId?: string) {
    const index = rowsById.get(id);
    if (index === undefined) return;
    setSelectedId(id);
    setReturnAdoption(adoptionId);
    requestAnimationFrame(() => zoomToRow(index));
  }

  const focusLane = useCallback(
    (id: string | null) => {
      setFocus((current) => (current === id ? null : id));
      setSelectedId(null);
      setReturnAdoption(undefined);
      const index = records.findIndex(({ node }) => (id === "" ? node.main : node.branchId === id));
      if (id === null || index < 0) return;
      const lane = id === "" ? 0 : (topology.lanes.get(id) ?? 0);
      requestAnimationFrame(() => zoomToRow(index, lane));
    },
    [records, topology.lanes, zoomToRow],
  );

  function keyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    const key = event.key;
    if (key === "+" || key === "=") zoom(1.25);
    else if (key === "-") zoom(0.8);
    else if (key === "0") fit();
    else if (key === "Home") goLatest();
    else if (key === "ArrowUp") pan(0, 80);
    else if (key === "ArrowDown") pan(0, -80);
    else if (key === "ArrowLeft") pan(80, 0);
    else if (key === "ArrowRight") pan(-80, 0);
    else return;
    event.preventDefault();
  }

  function goLatest() {
    setFocus(null);
    setReturnAdoption(undefined);
    if (selectedId) setSelectedId(records[0]?.node.event.id ?? null);
    latest();
  }

  function miniJump(event: MouseEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    center(
      { x: Math.max(0, Math.min(stage.width, point.x)), y: Math.max(0, Math.min(stage.height, point.y)) },
      camera.scale < 0.52 ? Math.min(1, (size.width - 24) / Math.min(stage.width, 480)) : undefined,
    );
  }

  const { x, y, scale } = camera;
  const grid = Math.max(12, scale * 24);
  const overview = scale < 0.52 && records.length >= 10;
  const labels = lanes.map((branches) => {
    const branch = branches.find((item) => item.id === highlight) ?? branches[0];
    return !branch
      ? "主线"
      : branches.length > 1 && branch.id !== highlight
        ? `${branches.length} 个分支`
        : branch.title.split(/[：:]/, 1)[0].replace(/\s*方案$/, "") || branch.title;
  });
  const { start, length } = canvasRowWindow(records.length, y, rowHeight * scale, size.height);
  const { visibleGraph, visibleRecords } = useMemo(() => {
    if (overview || length === records.length) return { visibleGraph: graph, visibleRecords: records };
    return {
      visibleGraph: projectEvolutionGraph(topology, rows, length, laneWidth, rowHeight, 10 - start * rowHeight, start),
      visibleRecords: records.slice(start, start + length),
    };
  }, [overview, start, length, records, graph, topology, rows, rowHeight, laneWidth]);
  return (
    <dialog
      className="task-evolution-graph task-tree-canvas"
      data-sparse={sparse || undefined}
      ref={dialog}
      aria-labelledby={titleId}
      onClickCapture={(event) => {
        if (search.open && !(event.target as Element).closest(".task-tree-canvas-bar")) {
          beforeSearch.current = null;
          search.close(false);
        }
      }}
      onKeyDown={(event) => {
        search.shortcut(event);
        if (event.key === "Escape") event.stopPropagation();
        if (
          !event.shiftKey ||
          event.ctrlKey ||
          event.altKey ||
          event.metaKey ||
          (event.target as Element).closest("input, textarea, select")
        )
          return;
        if (event.code === "Digit1") {
          event.preventDefault();
          fit();
        } else if (event.code === "Digit2" && selectedIndex !== undefined) {
          event.preventDefault();
          zoomToRow(selectedIndex);
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="task-tree-canvas-bar">
        <div className="task-tree-canvas-heading">
          <GitBranch size={23} aria-hidden="true" />
          <div>
            <h2 id={titleId}>全屏演进画布</h2>
            <p>{evolution.goal.objective}</p>
          </div>
        </div>
        <TaskEvolutionSearch
          search={search}
          onOpen={() => {
            beforeSearch.current = {
              x: (size.width / 2 - x) / scale,
              y: (size.height / 2 - y) / scale,
              scale,
            };
          }}
        />
        <button
          type="button"
          className="task-tree-canvas-icon"
          aria-label="退出全屏演进画布"
          title="退出 (Esc)"
          onClick={onClose}
        >
          <X size={19} aria-hidden="true" />
        </button>
      </header>
      <div className="task-tree-canvas-controls">
        <label className="task-tree-canvas-field">
          <span>分支</span>
          <select
            aria-label="画布分支"
            value={focus === "" ? mainOption : (focus ?? "")}
            onChange={(event) => focusLane(event.target.value === mainOption ? "" : event.target.value || null)}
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
        <label className="task-tree-canvas-field">
          <span>日期</span>
          <select aria-label="按日期定位" value="" onChange={(event) => locate(event.target.value)}>
            <option value="" disabled>
              定位日期
            </option>
            {[...dates].map(([date, id]) => (
              <option key={date} value={id}>
                {date}
              </option>
            ))}
          </select>
        </label>
        <div className="task-tree-canvas-tools">
          <div className="task-tree-zoom" role="group" aria-label="缩放">
            <button
              className="task-tree-canvas-icon"
              type="button"
              aria-label="缩小"
              title="缩小 (-)"
              onClick={() => zoom(0.8)}
            >
              <Minus size={16} aria-hidden="true" />
            </button>
            <output aria-label="缩放比例">{Math.round(scale * 1000) / 10}%</output>
            <button
              className="task-tree-canvas-icon"
              type="button"
              aria-label="放大"
              title="放大 (+)"
              onClick={() => zoom(1.25)}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>
          <button type="button" onClick={fit} title="适应画布 (0 / Shift + 1)" aria-keyshortcuts="0 Shift+1">
            <Maximize size={15} aria-hidden="true" />
            适应画布
          </button>
          <button type="button" onClick={goLatest} title="回到最新 (Home)">
            <Crosshair size={15} aria-hidden="true" />
            回到最新
          </button>
        </div>
      </div>
      <div className="task-tree-canvas-layout">
        <div className="task-tree-canvas-plot">
          <div
            ref={viewport}
            className="task-tree-viewport"
            role="region"
            tabIndex={0}
            aria-label="演进画布视口"
            aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight + - 0 Home"
            data-moving={moving && !dragging}
            data-dragging={dragging}
            data-overview={overview}
            data-lenis-prevent-wheel="true"
            style={
              {
                "--canvas-grid": `${grid}px`,
                "--canvas-grid-x": `${x % grid}px`,
                "--canvas-grid-y": `${y % grid}px`,
              } as CSSProperties
            }
            onKeyDown={keyboard}
            onPointerDown={pointerDown}
            onPointerMove={pointerMove}
            onPointerUp={pointerEnd}
            onPointerCancel={pointerEnd}
            onLostPointerCapture={pointerEnd}
            onPointerLeave={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) pointerEnd(event);
            }}
            onClickCapture={suppressDragClick}
          >
            {scale >= 0.6 && (
              <div
                className="task-tree-canvas-lane-labels"
                aria-hidden="true"
                style={{
                  transform: `translate(${x}px, ${Math.max(0, y - 47)}px)`,
                  gridAutoColumns: `${laneWidth * scale}px`,
                }}
              >
                {lanes.map((branches, lane) => {
                  const branch = branches.find((item) => item.id === highlight) ?? branches[0];
                  return (
                    <span
                      key={lane}
                      title={labels[lane]}
                      style={{ "--node-color": color(branch?.id) } as CSSProperties}
                    >
                      {lane && laneWidth * scale < 39 ? lane : labels[lane]}
                    </span>
                  );
                })}
              </div>
            )}
            {overview ? (
              <TaskEvolutionOverview
                graph={graph}
                records={records}
                labels={labels}
                color={color}
                camera={camera}
                size={size}
                stageWidth={stage.width}
                selectedId={selectedId}
                focus={highlight ?? null}
                locate={(id) => {
                  locate(id);
                  viewport.current?.focus({ preventScroll: true });
                }}
              />
            ) : (
              <div
                className="task-tree-canvas-world"
                style={{
                  width: stage.width,
                  height: stage.height,
                  transform: `translate(${x}px, ${y}px) scale(${scale})`,
                }}
              >
                <div
                  style={{ position: "absolute", insetInline: 0, top: start * rowHeight, height: visibleGraph.height }}
                >
                  <CanvasContent
                    graph={visibleGraph}
                    firstRow={start}
                    laneWidth={laneWidth}
                    recordWidth={recordWidth}
                    records={visibleRecords}
                    selected={matchId ?? selectedId}
                    matches={search.byId}
                    hovered={hovered}
                    latest={records[0]?.node.event.id}
                    highlight={highlight}
                    traceId={trace?.id}
                    tracingBack={trace?.resultId === selectedId}
                    color={color}
                    versions={versions}
                    dim={dim}
                    select={select}
                    focusLane={focusLane}
                    hover={setHovered}
                    hoverLane={setHoveredLane}
                    centerRecord={zoomToRow}
                  />
                </div>
              </div>
            )}
          </div>
          <div className="task-tree-minimap" id={mapId} hidden={narrow && !showMap}>
            <span>导航图</span>
            <svg
              viewBox={`0 0 ${stage.width} ${stage.height}`}
              preserveAspectRatio="none"
              onClick={miniJump}
              aria-hidden="true"
            >
              <OverviewPaths graph={graph} color={color} miniature />
              <rect
                x={graph.width + 3}
                y={2}
                width={recordWidth - 6}
                height={Math.max(1, graph.height - 4)}
                fill="var(--muted)"
                opacity=".15"
              />
              <rect
                x={-x / scale}
                y={-y / scale}
                width={size.width / scale}
                height={size.height / scale}
                fill="var(--primary)"
                fillOpacity=".12"
                stroke="var(--primary)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </div>
        </div>
        {selected && (
          <aside className="task-tree-canvas-inspector" aria-label="画布节点详情">
            <header style={{ "--node-color": color(selected.node.branchId) } as CSSProperties}>
              <div>
                <small>第 {records.length - selectedIndex!} 条记录</small>
                <h3>
                  {selected.label}
                  {versions.has(selected.node.event.id) && ` · V${versions.get(selected.node.event.id)}`}
                </h3>
                <time dateTime={selected.node.event.occurredAt}>{selected.time}</time>
              </div>
              <button
                className="task-tree-canvas-icon"
                type="button"
                aria-label="缩放到所选记录"
                title="缩放到所选记录 (Shift + 2)"
                aria-keyshortcuts="Shift+2"
                onClick={() => zoomToRow(selectedIndex!)}
              >
                <Scan size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="task-tree-canvas-icon"
                aria-label="关闭画布节点详情"
                onClick={() => {
                  setSelectedId(null);
                  setReturnAdoption(undefined);
                  viewport.current?.focus();
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </header>
            {trace && result && (
              <div className="task-tree-decision" style={{ "--node-color": color(trace.branchId) } as CSSProperties}>
                <div>
                  <strong>
                    {selected.branch?.title} · 结论 V{versions.get(result.id)} → 主线
                    {trace.withdrawnBy ? " · 已撤回" : ""}
                  </strong>
                  {selectedId !== result.id && <p>{result.summary}</p>}
                  <p>采纳理由：{trace.reason}</p>
                </div>
                {selectedId === result.id ? (
                  <button type="button" onClick={() => locate(trace.id)}>
                    返回采纳记录
                  </button>
                ) : (
                  <button type="button" onClick={() => locate(result.id, trace.id)}>
                    定位来源结论
                  </button>
                )}
                {trace.withdrawnBy && trace.withdrawnBy !== selectedId && (
                  <button type="button" onClick={() => locate(trace.withdrawnBy!)}>
                    查看撤回记录
                  </button>
                )}
                {selectedId === trace.withdrawnBy && (
                  <button type="button" onClick={() => locate(trace.id)}>
                    定位原采纳
                  </button>
                )}
              </div>
            )}
            <TaskEvolutionEventDetails
              evolution={evolution}
              event={selected.node.event}
              hasDecisionSummary={Boolean(result)}
            />
            <div className="task-tree-canvas-related">
              {relatedAdoptions.map(
                (item) =>
                  item.id !== trace?.id && (
                    <button type="button" key={item.id} onClick={() => locate(item.id)}>
                      {item.reason}
                      {item.withdrawnBy ? "（已撤回）" : ""}
                    </button>
                  ),
              )}
            </div>
          </aside>
        )}
      </div>
      <footer className="task-tree-canvas-footer">
        <span>
          {records.length} 条记录 · {evolution.branches.length} 个探索分支
        </span>
        {narrow ? (
          <button
            type="button"
            aria-expanded={showMap}
            aria-controls={mapId}
            onClick={() => setShowMap((open) => !open)}
          >
            <MapIcon size={14} aria-hidden="true" />
            导航图
          </button>
        ) : (
          <span>{overview ? "点击节点或记录放大查看" : "拖动平移 · 滚轮缩放"}</span>
        )}
      </footer>
    </dialog>
  );
}

type CanvasGraph = ReturnType<typeof projectEvolutionGraph>;
type CanvasRecord = ReturnType<typeof describeEvolutionEvent> & { node: EvolutionGraphNode; time: string };

const CanvasContent = memo(function CanvasContent({
  graph,
  firstRow,
  matches,
  laneWidth,
  recordWidth,
  records,
  selected,
  latest,
  hovered,
  highlight,
  traceId,
  tracingBack,
  color,
  versions,
  dim,
  select,
  focusLane,
  hover,
  hoverLane,
  centerRecord,
}: {
  graph: CanvasGraph;
  firstRow: number;
  matches: ReadonlyMap<string, EvolutionMatch>;
  laneWidth: number;
  recordWidth: number;
  records: CanvasRecord[];
  selected: string | null;
  latest?: string;
  hovered?: string;
  highlight?: string;
  traceId?: string;
  tracingBack: boolean;
  color: CanvasProps["color"];
  versions: CanvasProps["versions"];
  dim: (node: EvolutionGraphNode) => boolean;
  select: (id: string) => void;
  focusLane: (id: string) => void;
  hover: (id?: string) => void;
  hoverLane: (id?: string) => void;
  centerRecord: (index: number, target: "record") => void;
}) {
  const { rowHeight } = graph;
  const [keyboardId, setKeyboardId] = useState<string>();
  const list = useRef<HTMLOListElement>(null);
  const tabTarget =
    [keyboardId, selected, latest].find(
      (candidate) => candidate && records.some((item) => item.node.event.id === candidate),
    ) ?? records[0]?.node.event.id;
  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === "ArrowDown" ? index + 1 : event.key === "ArrowUp" ? index - 1 : index;
    if (next === index) return;
    event.preventDefault();
    list.current?.children[next]?.querySelector("button")?.focus({ preventScroll: true });
  }
  return (
    <>
      <TaskEvolutionRails
        graph={graph}
        featured
        annotated={graph.rows.length <= 4 && laneWidth >= 130}
        laneWidth={laneWidth}
        latestId={latest}
        selectedId={selected}
        hoveredId={hovered}
        highlight={highlight}
        traceId={traceId ? `merge:${traceId}` : undefined}
        tracingBack={tracingBack}
        color={color}
        dim={dim}
        onHoverLane={hoverLane}
        onHoverNode={hover}
        onSelectNode={select}
        onSelectLane={focusLane}
      />
      <ol ref={list} className="task-tree-canvas-records" style={{ left: graph.width, width: recordWidth }}>
        {records.map(({ node, label, detail, branch, adoption, time }, index) => {
          const id = node.event.id;
          const match = matches.get(id);
          const version = versions.get(adoption?.resultId ?? id);
          return (
            <li
              key={id}
              style={
                { top: index * rowHeight, height: rowHeight, "--node-color": color(node.branchId) } as CSSProperties
              }
            >
              <button
                type="button"
                aria-pressed={selected === id}
                tabIndex={tabTarget === id ? 0 : -1}
                data-dimmed={dim(node)}
                aria-label={`${label} · ${detail || branch?.title || "主线"}`}
                title={detail || label}
                onClick={() => select(id)}
                onKeyDown={(event) => moveFocus(event, index)}
                onFocus={(event) => {
                  if (!event.currentTarget.matches(":focus-visible")) return;
                  setKeyboardId(id);
                  centerRecord(firstRow + index, "record");
                }}
                onMouseMove={() => {
                  if (hovered !== id) hover(id);
                }}
                onMouseLeave={() => hover()}
              >
                <strong>{match && !match.inMeta ? <MatchText match={match} /> : detail || label}</strong>
                <small>
                  <span>
                    {id === latest ? "最新 · " : ""}
                    {match?.inMeta ? (
                      <MatchText match={match} />
                    ) : node.marker === "fork" ? (
                      "从主线分出"
                    ) : (
                      (branch?.title ?? "主线")
                    )}
                    {!match?.inMeta && detail && node.marker !== "fork" ? ` · ${label}` : ""}
                    {version ? ` V${version}` : ""}
                  </span>
                  <time dateTime={node.event.occurredAt} title={time}>
                    {recordWidth < 300 ? time.replace(/^\d{4}\//, "") : time}
                  </time>
                </small>
              </button>
            </li>
          );
        })}
      </ol>
    </>
  );
});
