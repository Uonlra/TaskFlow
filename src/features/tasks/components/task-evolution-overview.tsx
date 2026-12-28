import { memo, useMemo, useState, type CSSProperties, type MouseEvent } from "react";
import { ChevronRight } from "lucide-react";
import type { EvolutionGraphNode, projectEvolutionGraph } from "@/features/tasks/utils/task-evolution-graph";
import { overviewLabels, overviewPointAt } from "@/features/tasks/utils/task-evolution-overview";

type OverviewGraph = ReturnType<typeof projectEvolutionGraph>;
type Tone = (id?: string) => string;

export const OverviewPaths = memo(function OverviewPaths({
  graph,
  color,
  focus,
  miniature = false,
}: {
  graph: OverviewGraph;
  color: Tone;
  focus?: string | null;
  miniature?: boolean;
}) {
  return graph.paths.map(({ edge, d }) => {
    const muted = focus != null && (edge.branchId ?? "") !== focus;
    return (
      <path
        key={edge.id}
        d={d}
        fill="none"
        stroke={color(edge.branchId)}
        strokeLinecap="round"
        strokeDasharray={!miniature && edge.kind === "merge" ? "4 4" : undefined}
        strokeWidth={miniature ? 1 : edge.kind === "main" ? 3 : 2}
        opacity={muted ? 0.18 : edge.withdrawn ? 0.35 : 0.85}
        vectorEffect="non-scaling-stroke"
      />
    );
  });
});

type Props = {
  graph: OverviewGraph;
  records: { node: EvolutionGraphNode; label: string; detail: string; time: string }[];
  labels: string[];
  color: Tone;
  camera: { x: number; y: number; scale: number };
  size: { width: number; height: number };
  stageWidth: number;
  selectedId: string | null;
  focus: string | null;
  locate: (id: string) => void;
};

export function TaskEvolutionOverview({
  graph,
  records,
  labels,
  color,
  camera,
  size,
  stageWidth,
  selectedId,
  focus,
  locate,
}: Props) {
  const compact = size.width < 650;
  const total = Math.max(
    1,
    Math.min(size.width - (compact ? 24 : 110), Math.max(628, Math.min(1000, labels.length * 76 + 380))),
  );
  const width = Math.max(1, Math.round(total * (compact ? 0.43 : 0.53)));
  const pitch = graph.rowHeight * camera.scale;
  const height = pitch * records.length;
  const left = camera.x + (stageWidth * camera.scale) / 2 - total / 2;
  const top = camera.y;
  const slots = useMemo(
    () => overviewLabels(records, pitch, top, size.height, selectedId, focus),
    [records, pitch, top, size.height, selectedId, focus],
  );
  const laneWidth = width / labels.length;
  const x = (lane: number) => (lane + 0.5) * laneWidth;
  const y = (index: number) => (index + 0.5) * pitch;
  const [preview, setPreview] = useState<number>();
  const pointed = preview === undefined ? undefined : records[preview];
  function pointAt(event: MouseEvent<SVGSVGElement>, radius: number) {
    const rect = event.currentTarget.getBoundingClientRect();
    return overviewPointAt(records, pitch, laneWidth, event.clientX - rect.left, event.clientY - rect.top, radius);
  }

  return (
    <div
      className="task-tree-overview"
      role="group"
      aria-label="演进概览"
      style={{ width: total, height, transform: `translate(${left}px,${top}px)` }}
    >
      <div
        className="task-tree-overview-lanes"
        style={{ width, gridTemplateColumns: `repeat(${labels.length}, minmax(0,1fr))` }}
        aria-hidden="true"
      >
        {labels.map((text, lane) => (
          <span key={lane} title={text}>
            {laneWidth > 38 ? text : laneWidth >= 16 ? (lane === 0 ? "主线" : lane) : ""}
          </span>
        ))}
      </div>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${graph.width} ${graph.height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <OverviewPaths graph={graph} color={color} focus={focus} />
      </svg>
      <svg
        width={width}
        height={height}
        aria-hidden="true"
        className="task-tree-overview-points"
        data-aiming={pointed ? true : undefined}
        onPointerMove={(event) => {
          if (event.buttons || event.pointerType === "touch") return setPreview(undefined);
          setPreview(pointAt(event, 12));
        }}
        onPointerLeave={() => setPreview(undefined)}
        onClick={(event) => {
          const index = pointAt(event, (event.nativeEvent as PointerEvent).pointerType === "touch" ? 20 : 12);
          if (index !== undefined) locate(records[index].node.event.id);
        }}
      >
        <OverviewMarkers
          records={records}
          laneWidth={laneWidth}
          pitch={pitch}
          color={color}
          selectedId={selectedId}
          focus={focus}
        />
      </svg>
      {pointed && preview !== undefined && (
        <div
          className="task-tree-overview-target"
          aria-hidden="true"
          style={
            {
              left: x(pointed.node.lane),
              top: y(preview),
              "--node-color": color(pointed.node.branchId),
            } as CSSProperties
          }
        >
          {!slots.includes(preview) && (
            <span data-below={top + y(preview) < 60}>
              #{records.length - preview} · {pointed.detail || pointed.label}
            </span>
          )}
        </div>
      )}
      {slots.map((index) => {
        const { node, label, detail, time } = records[index];
        const id = node.event.id;
        return (
          <div
            className="task-tree-overview-label"
            key={id}
            data-preview={preview === index || undefined}
            style={
              {
                top: y(index),
                left: width,
                "--node-color": color(node.branchId),
                "--distance": `${Math.max(0, width - x(node.lane) - 8)}px`,
              } as CSSProperties
            }
          >
            <button
              type="button"
              aria-label={`放大并查看第 ${records.length - index} 条记录，${label} ${detail}`}
              title={`${label} · ${detail || time}`}
              onClick={() => locate(id)}
              onPointerEnter={(event) => {
                if (!event.buttons) setPreview(index);
              }}
              onPointerLeave={() => setPreview(undefined)}
              onFocus={() => setPreview(index)}
              onBlur={() => setPreview(undefined)}
              aria-pressed={id === selectedId}
            >
              <span>{index === 0 ? "最新" : node.marker === "start" ? "起点" : `#${records.length - index}`}</span>
              <strong>{detail || label}</strong>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

const OverviewMarkers = memo(function OverviewMarkers({
  records,
  selectedId,
  focus,
  color,
  pitch,
  laneWidth,
}: Pick<Props, "records" | "selectedId" | "focus" | "color"> & { pitch: number; laneWidth: number }) {
  return records.map(({ node }, i) => {
    const active = node.event.id === selectedId || i === 0;
    const muted = focus !== null && !(focus === "" ? node.main : node.branchId === focus);
    const key = node.marker !== "event" || active;
    return (
      <g
        key={node.event.id}
        data-overview-node={node.event.id}
        transform={`translate(${(node.lane + 0.5) * laneWidth} ${(i + 0.5) * pitch})`}
        fill={color(node.branchId)}
        opacity={muted ? 0.25 : 1}
        stroke="var(--evolution-rail-surface)"
        strokeWidth={key ? 1.5 : 0}
      >
        {active && <circle r={11} opacity={0.22} stroke="none" />}
        {node.marker === "fork" || node.marker === "merge" || node.marker === "withdrawn" ? (
          <rect
            x={-4.5}
            y={-4.5}
            width={9}
            height={9}
            rx={node.marker === "fork" ? 1.5 : 2.5}
            transform={node.marker === "fork" ? "rotate(45)" : undefined}
          />
        ) : (
          <circle r={active ? 6 : key ? 4.5 : Math.min(3, Math.max(1.4, pitch / 3))} />
        )}
      </g>
    );
  });
});
