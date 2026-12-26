import type { CSSProperties } from "react";
import type { ExplorationBranch } from "@/features/tasks/types/task-evolution.types";
import {
  type EvolutionGraphNode,
  type EvolutionGraphPath,
  type EvolutionGraphRow,
} from "@/features/tasks/utils/task-evolution-graph";

export function RailLabels({
  lanes,
  focus,
  emphasize,
  color,
  activeLabel,
}: {
  lanes: ExplorationBranch[][];
  focus: string | null;
  emphasize: (id: string | null) => void;
  color: (id?: string) => string;
  activeLabel?: string;
}) {
  return (
    <div className="task-tree-labels">
      <div className="task-tree-lanes" role="group" aria-label="聚焦轨道">
        {lanes.map((branches, lane) => {
          const branch = branches.find((item) => item.id === focus) ?? branches.at(-1);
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
                title={branches.map((item) => item.title).join(" / ")}
              >
                <span aria-hidden="true">{active ? shortTitle : `${branches.length} 支`}</span>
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
        <strong title={activeLabel}>{activeLabel || "活动记录"}</strong>
        <span>最新在上</span>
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

type RailProps = {
  graph: { width: number; height: number; rowHeight: number; paths: EvolutionGraphPath[]; rows: EvolutionGraphRow[] };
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
      {Array.from({ length: graph.width / laneWidth }, (_, lane) => (
        <line
          key={lane}
          x1={(lane + 0.5) * laneWidth}
          x2={(lane + 0.5) * laneWidth}
          y1={0}
          y2={graph.height}
          className="task-tree-guide"
        />
      ))}
      {paths.map(({ edge, d }) => {
        const traced = traceId === edge.id;
        const active = highlight !== undefined && (edge.branchId ?? "") === highlight;
        const muted = traceId ? !traced : highlight !== undefined && !active;
        const weight = traced ? 3.8 : edge.kind === "main" ? 3.6 : active ? 3.3 : 2.6;
        return (
          <g
            key={edge.id}
            className="task-tree-edge"
            opacity={muted ? 0.2 : edge.withdrawn && !traced ? 0.55 : 1}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            stroke={color(edge.branchId)}
          >
            {(edge.kind === "merge" || edge.kind === "fork") && (
              <path d={d} stroke="var(--evolution-rail-surface)" strokeWidth={weight + 4} />
            )}
            <path
              d={d}
              strokeWidth={weight}
              strokeDasharray={edge.withdrawn ? "1 5" : edge.kind === "merge" ? "6 5" : undefined}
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
                if (edge.kind === "merge" && edge.to) onSelectNode(edge.to);
                else onSelectLane(edge.branchId ?? "");
              }}
            />
          </g>
        );
      })}
      {graph.rows.map((row, index) => {
        if (row.type !== "event") return null;
        const { node } = row;
        const selected = selectedId === row.id;
        const latest = latestId === row.id;
        const x = (node.lane + 0.5) * laneWidth;
        const y = (index + 0.5) * graph.rowHeight;
        return (
          <g
            key={row.id}
            className="task-tree-node"
            data-event-node={row.id}
            data-marker={node.marker}
            data-hovered={hoveredId === row.id || undefined}
            style={{ transform: `translate(${x}px, ${y}px)`, color: color(node.branchId) }}
            opacity={dim(node) && !selected ? 0.32 : 1}
          >
            {latest && <circle r={13} fill="currentColor" fillOpacity={0.16} />}
            {selected && (
              <circle className="task-tree-ring" r={13} fill="none" stroke="currentColor" strokeWidth={1.6} />
            )}
            <g className="task-tree-mark" strokeWidth={2} stroke="var(--evolution-rail-surface)" fill="currentColor">
              <Marker marker={node.marker} />
            </g>
            <circle
              r={15}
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
