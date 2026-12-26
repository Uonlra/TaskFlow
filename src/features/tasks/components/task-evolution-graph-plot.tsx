import type { CSSProperties } from "react";
import {
  EVOLUTION_GRAPH_INSET,
  EVOLUTION_LANE_WIDTH,
  EVOLUTION_ROW_HEIGHT,
  type EvolutionGraphNode,
  type projectEvolutionGraph,
} from "@/features/tasks/utils/task-evolution-graph";

type EvolutionGraphPlotProps = {
  graph: ReturnType<typeof projectEvolutionGraph>;
  guideId: string;
  selectedId: string | null;
  latestEventId?: string;
  highlighted?: string;
  colorForBranch: (branchId?: string) => string;
  colorForNode: (node: EvolutionGraphNode) => string;
};

export function EvolutionGraphPlot({
  graph,
  guideId,
  selectedId,
  latestEventId,
  highlighted,
  colorForBranch,
  colorForNode,
}: EvolutionGraphPlotProps) {
  const edges = graph.paths
    .map((path) => {
      const { edge } = path;
      const selected = selectedId !== null && (edge.to === selectedId || edge.from === selectedId);
      const emphasized = selected || (highlighted !== undefined && edge.branchId === highlighted);
      const dimmed = !selected && Boolean(highlighted && edge.branchId && edge.branchId !== highlighted);
      const junction = edge.kind === "fork" || edge.kind === "merge";
      return { ...path, emphasized, dimmed, junction };
    })
    .sort((a, b) => Number(a.emphasized) - Number(b.emphasized) || Number(a.junction) - Number(b.junction));

  return (
    <svg
      className="task-evolution-graph-svg"
      width={graph.width}
      height={graph.height}
      viewBox={`0 0 ${graph.width} ${graph.height}`}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <pattern
          id={guideId}
          x={EVOLUTION_GRAPH_INSET - 1}
          width={EVOLUTION_LANE_WIDTH}
          height={8}
          patternUnits="userSpaceOnUse"
        >
          <circle className="task-evolution-graph-guide" cx={1} cy={4} r={0.8} />
        </pattern>
      </defs>
      <rect width={graph.width} height={graph.height} fill={`url(#${guideId})`} />
      {edges.map(({ edge, d, continuation, emphasized, dimmed, junction }) => (
        <g
          key={edge.id}
          className="task-evolution-graph-edge"
          data-route={edge.kind}
          data-emphasized={emphasized || undefined}
          data-dimmed={dimmed || undefined}
          data-withdrawn={edge.withdrawn || undefined}
          data-continuation={continuation || undefined}
          style={{ "--edge-color": colorForBranch(edge.branchId) } as CSSProperties}
        >
          {junction ? <path className="task-evolution-graph-edge-casing" d={d} /> : null}
          <path
            className="task-evolution-graph-edge-line"
            d={d}
            data-edge-kind={edge.kind}
            data-source-event={edge.from}
            data-target-event={edge.to ?? "continuing"}
          />
        </g>
      ))}
      {graph.rows.map((row, index) => {
        if (row.type !== "event") return null;
        const { node } = row;
        const x = EVOLUTION_GRAPH_INSET + node.lane * EVOLUTION_LANE_WIDTH;
        const y = (index + 0.5) * EVOLUTION_ROW_HEIGHT;
        const selected = row.id === selectedId;
        const latest = row.id === latestEventId;
        const dimmed = !selected && Boolean(highlighted && node.branchId && node.branchId !== highlighted);
        const marker = getNodeMarker(node);

        return (
          <g
            key={row.id}
            className="task-evolution-graph-node"
            transform={`translate(${x} ${y})`}
            data-event-node={row.id}
            data-marker={marker}
            data-selected={selected || undefined}
            data-latest={latest || undefined}
            data-dimmed={dimmed || undefined}
            style={{ "--node-color": colorForNode(node) } as CSSProperties}
          >
            {selected || latest ? <circle className="task-evolution-graph-node-halo" r={selected ? 13 : 11} /> : null}
            <NodeGlyph marker={marker} />
          </g>
        );
      })}
    </svg>
  );
}

type NodeMarker = EvolutionGraphNode["marker"] | "baseline" | "result" | "complete";

function getNodeMarker(node: EvolutionGraphNode): NodeMarker {
  switch (node.event.kind) {
    case "baseline":
      return "baseline";
    case "submit_result":
      return "result";
    case "complete":
      return "complete";
    default:
      return node.marker;
  }
}

function NodeGlyph({ marker }: { marker: NodeMarker }) {
  switch (marker) {
    case "fork":
      return (
        <>
          <path className="task-evolution-graph-point" d="M0 -7 7 0 0 7 -7 0Z" />
          <circle className="task-evolution-graph-point-center" r={1.8} />
        </>
      );
    case "merge":
      return (
        <>
          <rect className="task-evolution-graph-point" x={-7} y={-7} width={14} height={14} rx={4} />
          <path className="task-evolution-graph-point-symbol" d="M3 -2.75H1L-2.5 1.5M-2.5 -1.25V1.5H.25" />
        </>
      );
    case "result":
      return <rect className="task-evolution-graph-point" x={-5} y={-5} width={10} height={10} rx={2} />;
    case "complete":
      return (
        <>
          <circle className="task-evolution-graph-point" r={7} />
          <path className="task-evolution-graph-point-symbol" d="m-3 0 2 2 4-4" />
        </>
      );
    case "paused":
    case "ended":
    case "transferred":
    case "withdrawn":
      return (
        <>
          <circle className="task-evolution-graph-point" r={6.5} />
          <path
            className="task-evolution-graph-point-symbol"
            d={
              marker === "paused"
                ? "M-1.5 -2.2v4.4M1.5 -2.2v4.4"
                : marker === "transferred"
                  ? "M-2 2 2.5 -2.5M-.5 -2.5h3v3"
                  : "M-2 -2l4 4M-2 2l4 -4"
            }
          />
        </>
      );
    default:
      return <circle className="task-evolution-graph-point" r={marker === "baseline" ? 6.5 : 4.75} />;
  }
}

export function EvolutionGraphLegend({
  forks,
  results,
  merges,
  withdrawals,
}: {
  forks: boolean;
  results: boolean;
  merges: boolean;
  withdrawals: boolean;
}) {
  return (
    <ul className="task-evolution-graph-legend" aria-label="演进图图例">
      <li>
        <span data-sample="main" aria-hidden="true" />
        主线
      </li>
      {forks ? (
        <li>
          <span data-sample="fork" aria-hidden="true" />
          分叉
        </li>
      ) : null}
      {results ? (
        <li>
          <span data-sample="result" aria-hidden="true" />
          结论
        </li>
      ) : null}
      {merges ? (
        <li>
          <span data-sample="merge" aria-hidden="true" />
          纳入主线
        </li>
      ) : null}
      {withdrawals ? (
        <li>
          <span data-sample="withdrawn" aria-hidden="true" />
          已撤回的纳入
        </li>
      ) : null}
    </ul>
  );
}
