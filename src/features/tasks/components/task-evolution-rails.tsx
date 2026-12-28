import { useId, type CSSProperties } from "react";
import { ArrowUp, ChevronLeft, ChevronRight, History } from "lucide-react";
import type { ExplorationBranch } from "@/features/tasks/types/task-evolution.types";
import { type EvolutionGraphNode, type projectEvolutionGraph } from "@/features/tasks/utils/task-evolution-graph";

export function RailLabels({
  lanes,
  focus,
  highlight,
  emphasize,
  color,
  activeLabel,
  navigation,
}: {
  lanes: ExplorationBranch[][];
  focus: string | null;
  highlight?: string;
  emphasize: (id: string | null) => void;
  color: (id?: string) => string;
  activeLabel?: string;
  navigation?: { first: number; count: number; move: (steps: number) => void };
}) {
  return (
    <div className="task-tree-labels">
      <div className="task-tree-lanes" role="group" aria-label="聚焦轨道">
        {lanes.map((branches, lane) => {
          const branch =
            branches.find((item) => item.id === focus) ??
            branches.find((item) => item.id === highlight) ??
            branches.at(-1);
          const id = branch?.id ?? "";
          const title = branch?.title ?? "主线";
          const shortTitle =
            title
              .split(/[：:]/, 1)[0]
              .replace(/\s*方案$/, "")
              .trim() || title;
          const style = { "--node-color": color(branch?.id) } as CSSProperties;
          // A lane can be reused after the previous exploration has closed.
          if (branches.length > 1) {
            const active = branches.some((item) => item.id === focus);
            return (
              <label
                key={lane}
                className="task-tree-shared"
                style={style}
                data-active={active}
                data-highlighted={highlight === id || undefined}
                title={branches.map((item) => item.title).join(" / ")}
              >
                <span aria-hidden="true">{active || highlight === id ? shortTitle : `${branches.length} 支`}</span>
                <select
                  aria-label={`轨道 ${lane + 1} 的分支`}
                  value={active ? id : ""}
                  onChange={(event) => emphasize(event.target.value || null)}
                >
                  <option value="">全部分支</option>
                  {branches.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </label>
            );
          }
          return (
            <button
              key={lane}
              type="button"
              style={style}
              aria-pressed={focus === id}
              data-highlighted={highlight === id || undefined}
              aria-label={`聚焦${title}`}
              title={title}
              onClick={() => emphasize(focus === id ? null : id)}
            >
              <span>{shortTitle}</span>
            </button>
          );
        })}
      </div>
      <div className="task-tree-record-label">
        {!navigation && <History size={14} aria-hidden="true" />}
        <strong title={activeLabel}>{activeLabel || "活动记录"}</strong>
        {navigation ? (
          <div className="task-tree-pan" role="group" aria-label="浏览分支轨道">
            <button
              type="button"
              disabled={navigation.first === 1}
              aria-label="上一组轨道"
              title="上一组轨道"
              onClick={() => navigation.move(-navigation.count)}
            >
              <ChevronLeft size={15} aria-hidden="true" />
            </button>
            <output aria-label="当前分支轨道">
              {navigation.first}
              {navigation.count > 1 ? `–${navigation.first + navigation.count - 1}` : ""} / {lanes.length - 1}
            </output>
            <button
              type="button"
              disabled={navigation.first + navigation.count >= lanes.length}
              aria-label="下一组轨道"
              title="下一组轨道"
              onClick={() => navigation.move(navigation.count)}
            >
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <span>
            最新在上 <ArrowUp size={12} aria-hidden="true" />
          </span>
        )}
      </div>
    </div>
  );
}

function Marker({ marker }: { marker: EvolutionGraphNode["marker"] }) {
  const paper = "var(--evolution-rail-surface)";
  switch (marker) {
    case "fork":
      return <rect x="-6" y="-6" width="12" height="12" rx="2" transform="rotate(45)" />;
    case "merge":
      return (
        <>
          <rect x="-8" y="-8" width="16" height="16" rx="4" />
          <circle r="2.6" fill={paper} stroke="none" />
        </>
      );
    case "result":
      return (
        <>
          <circle r="7" fill={paper} stroke="currentColor" />
          <circle r="4" stroke="none" />
        </>
      );
    case "start":
      return <circle r="5.5" fill={paper} stroke="currentColor" strokeWidth="2.6" />;
    case "paused":
    case "ended":
    case "transferred":
    case "withdrawn": {
      const icons = {
        paused: "M-2 -2.6v5.2M2 -2.6v5.2",
        ended: "M-2.5 -2.5l5 5M-2.5 2.5l5 -5",
        transferred: "M-3 3L3 -3M-2 -3h5v5",
        withdrawn: "M-1 -4L-4 -1l3 3M-4 -1h5a3 3 0 0 1 0 6",
      };
      return (
        <g fill={paper} stroke="currentColor">
          <circle r="7.5" />
          <path d={icons[marker]} fill="none" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );
    }
    default:
      return <circle r="6" />;
  }
}

const markerTitles: Record<EvolutionGraphNode["marker"], string> = {
  start: "起点",
  fork: "分出",
  merge: "采纳",
  paused: "搁置",
  ended: "结束",
  withdrawn: "撤回",
  transferred: "独立",
  result: "结论",
  event: "进展",
};

type RailProps = {
  graph: ReturnType<typeof projectEvolutionGraph>;
  featured?: boolean;
  annotated?: boolean;
  playback?: EvolutionGraphNode;
  laneWidth: number;
  latestId?: string;
  selectedId: string | null;
  hoveredId?: string;
  highlight?: string;
  traceId?: string;
  tracingBack: boolean;
  color: (id?: string) => string;
  dim: (node: EvolutionGraphNode) => boolean;
  onHoverLane: (branchId?: string) => void;
  onHoverNode: (id?: string) => void;
  onSelectNode: (id: string) => void;
  onSelectLane: (branchId: string) => void;
};

export function TaskEvolutionRails({
  graph,
  featured = false,
  annotated,
  playback,
  laneWidth,
  latestId,
  selectedId,
  hoveredId,
  highlight,
  traceId,
  tracingBack,
  color,
  dim,
  onHoverLane,
  onHoverNode,
  onSelectNode,
  onSelectLane,
}: RailProps) {
  const glowId = useId();
  const current = playback?.event;
  const laneFocus =
    highlight === undefined
      ? undefined
      : graph.rows.find(
          (row) => row.type === "event" && (highlight === "" ? row.node.main : row.node.branchId === highlight),
        );
  const focusId =
    current?.id ?? hoveredId ?? selectedId ?? laneFocus?.id ?? (highlight === undefined ? latestId : undefined);
  const focusIndex = graph.rows.findIndex((row) => row.id === focusId && row.type === "event");
  const focusRow = graph.rows[focusIndex];
  const focusX = focusRow?.type === "event" ? graph.x(focusRow.node.lane) : 0;
  const right = graph.viewport ? graph.viewport.left + graph.viewport.width : graph.width;
  const focusY = (focusIndex + 0.5) * graph.rowHeight;
  // Paint the active route last so it stays legible even at crossings.
  const paths = traceId
    ? [...graph.paths].sort((a, b) => Number(a.edge.id === traceId) - Number(b.edge.id === traceId))
    : graph.paths;
  return (
    <svg
      className="task-evolution-graph-svg"
      width={graph.width}
      height={graph.height}
      viewBox={`0 0 ${graph.width} ${graph.height}`}
      aria-hidden="true"
      focusable="false"
    >
      {featured && focusRow?.type === "event" && !graph.outside(focusRow.node.lane) && (
        <>
          <defs>
            <radialGradient id={glowId}>
              <stop stopColor={color(focusRow.node.branchId)} stopOpacity=".13" />
              <stop offset="1" stopColor={color(focusRow.node.branchId)} stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle
            className="task-tree-aura"
            style={{ transform: `translate(${focusX}px, ${focusY}px)` }}
            r={Math.min(146, graph.rowHeight * 1.3)}
            fill={`url(#${glowId})`}
          />
        </>
      )}
      {Array.from(
        { length: graph.width / laneWidth },
        (_, lane) =>
          !graph.outside(lane) && (
            <line
              key={lane}
              x1={graph.x(lane)}
              x2={graph.x(lane)}
              y1={0}
              y2={graph.height}
              className="task-tree-guide"
            />
          ),
      )}
      {featured &&
        graph.rows.map((row, index) => {
          if (row.type !== "event") return null;
          if (graph.outside(row.node.lane)) return null;
          const x = graph.x(row.node.lane);
          const y = (index + 0.5) * graph.rowHeight;
          const active = row.id === focusId;
          if (current && row.node.event.revision > current.revision) return null;
          return (
            <g
              key={row.id}
              className="task-tree-leader"
              stroke={color(row.node.branchId)}
              opacity={active ? 0.68 : 0.18}
            >
              <line x1={x + 14} y1={y} x2={right - 10} y2={y} strokeDasharray="2 4" />
              <circle cx={right - 8} cy={y} r={active ? 2.8 : 1.8} fill={color(row.node.branchId)} stroke="none" />
            </g>
          );
        })}
      {paths.map(({ edge, d, openTip }) => {
        const traced = traceId === edge.id;
        const active = highlight !== undefined && (edge.branchId ?? "") === highlight;
        const muted = traceId ? !traced : highlight !== undefined && !active;
        const action = current?.command?.action;
        const illuminated = current
          ? edge.to === current.id ||
            (edge.kind === "fork" && edge.from === current.id) ||
            (edge.kind === "merge" && action?.type === "withdraw_adoption" && edge.to === action.adoptionId)
          : !muted && !traceId && (edge.to === focusId || (edge.kind === "fork" && edge.from === focusId));
        const arriving = current && illuminated && edge.kind !== "merge" && !edge.withdrawn;
        const weight = (traced ? 3.8 : edge.kind === "main" ? 3.6 : active ? 3.3 : 2.6) + (featured ? 0.9 : 0);
        return (
          <g
            key={edge.id}
            className="task-tree-edge"
            data-lit={illuminated || undefined}
            opacity={muted ? 0.24 : edge.withdrawn && !traced && !illuminated ? 0.55 : 1}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            stroke={color(edge.branchId)}
          >
            {(edge.kind === "merge" || edge.kind === "fork") && (
              <path d={d} stroke="var(--evolution-rail-surface)" strokeWidth={weight + 4} />
            )}
            {featured && edge.kind !== "merge" && (
              <path
                className="task-tree-understroke"
                d={d}
                opacity={illuminated ? 0.16 : 0.07}
                strokeWidth={weight + 8}
              />
            )}
            <path
              d={d}
              strokeWidth={weight}
              strokeDasharray={edge.withdrawn ? "1 5" : edge.kind === "merge" ? "6 5" : undefined}
              data-arriving={arriving || undefined}
              pathLength={arriving ? 1 : undefined}
              data-edge-kind={edge.kind}
              data-source-event={edge.from}
              data-target-event={edge.to ?? "continuing"}
              data-traced={traced || undefined}
            />
            {traced && (
              <path
                key={String(tracingBack)}
                className="task-tree-trace"
                data-back={tracingBack}
                pathLength={1}
                d={d}
                strokeWidth={weight}
              />
            )}
            <path
              className="task-tree-edge-hit"
              d={d}
              stroke="transparent"
              strokeWidth={edge.kind === "merge" ? 12 : 16}
              onMouseEnter={() => onHoverLane(edge.branchId ?? "")}
              onMouseLeave={() => onHoverLane()}
              onClick={() => {
                if (current) onSelectNode(edge.to ?? edge.from);
                else if (edge.kind === "merge" && edge.to) onSelectNode(edge.to);
                else onSelectLane(edge.branchId ?? "");
              }}
            />
            {featured && illuminated && !traced && (
              <path
                key={current?.id ?? focusId}
                className="task-tree-signal"
                d={d}
                pathLength={1}
                stroke="#ffffff"
                strokeWidth={Math.max(1.5, weight * 0.65)}
              />
            )}
            {openTip && (
              <circle
                className="task-tree-open-tip"
                cx={openTip.x}
                cy={openTip.y}
                r={annotated ? 6.5 : 4.5}
                fill="var(--evolution-rail-surface)"
                strokeWidth={2.4}
              />
            )}
          </g>
        );
      })}
      {graph.rows.map((row, index) => {
        if (row.type !== "event") return null;
        const { node } = row;
        const selected = selectedId === row.id;
        const latest = latestId === row.id;
        const x = graph.x(node.lane);
        const y = (index + 0.5) * graph.rowHeight;
        const side = graph.outside(node.lane);
        if (side && graph.viewport) {
          const edge = side < 0 ? graph.viewport.left + laneWidth + 5 : right - 10;
          return (
            <g
              key={row.id}
              data-event-node={row.id}
              data-marker={node.marker}
              data-offscreen={side < 0 ? "left" : "right"}
              transform={`translate(${edge} ${y})`}
              color={color(node.branchId)}
              opacity={dim(node) ? 0.4 : 1}
              onClick={() => onSelectNode(row.id)}
            >
              <path
                transform={`scale(${side} 1)`}
                d="M-2 -4 L2 0 L-2 4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle r="10" className="task-tree-node-hit" fill="transparent" />
            </g>
          );
        }
        return (
          <g
            key={row.id}
            className="task-tree-node"
            data-event-node={row.id}
            data-marker={node.marker}
            data-focused={row.id === focusId || undefined}
            data-current={current?.id === row.id || undefined}
            data-latest={latest || undefined}
            data-hovered={hoveredId === row.id || undefined}
            style={{ transform: `translate(${x}px, ${y}px)`, color: color(node.branchId) }}
            opacity={dim(node) && !selected ? (current ? 0.14 : 0.32) : 1}
          >
            {latest && (
              <circle className="task-tree-halo" r={featured ? 18 : 13} fill="currentColor" fillOpacity={0.17} />
            )}
            {row.id === focusId && featured && (
              <circle className="task-tree-ripple" r={18} fill="none" stroke="currentColor" strokeOpacity={0.45} />
            )}
            {annotated && (!current || node.event.revision <= current.revision) && (
              <g
                className="task-tree-node-label"
                onClick={() => onSelectNode(row.id)}
                onMouseEnter={() => onHoverNode(row.id)}
                onMouseLeave={() => onHoverNode()}
                transform={`translate(${graph.width - x >= 90 ? 26 : -77}, -12)`}
              >
                <rect width={51} height={24} rx={5} fill="var(--evolution-rail-surface)" />
                <rect
                  width={51}
                  height={24}
                  rx={5}
                  fill="currentColor"
                  fillOpacity=".09"
                  stroke="currentColor"
                  strokeOpacity=".28"
                />
                <text x="25.5" y={16.5} fill="currentColor" textAnchor="middle">
                  {node.event.kind === "adjust_goal"
                    ? "目标"
                    : node.event.kind === "complete"
                      ? "验收"
                      : markerTitles[node.marker]}
                </text>
              </g>
            )}
            {selected && (
              <circle className="task-tree-ring" r={13} fill="none" stroke="currentColor" strokeWidth={1.6} />
            )}
            <g className="task-tree-mark" strokeWidth={2} stroke="var(--evolution-rail-surface)" fill="currentColor">
              <Marker marker={node.marker} />
            </g>
            <circle
              r={featured ? Math.min(22, laneWidth / 2) : 15}
              fill="transparent"
              className="task-tree-node-hit"
              onMouseEnter={() => onHoverNode(row.id)}
              onMouseLeave={() => onHoverNode()}
              onClick={() => onSelectNode(row.id)}
            />
          </g>
        );
      })}
    </svg>
  );
}
