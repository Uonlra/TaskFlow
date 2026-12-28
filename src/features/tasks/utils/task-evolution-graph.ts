import { curveBumpY, line } from "d3-shape";
import type { TaskEvolution, TaskEvolutionEvent } from "@/features/tasks/types/task-evolution.types";
import { isMainlineEvolutionEvent } from "@/features/tasks/utils/task-evolution-presentation";

export const EVOLUTION_ROW_HEIGHT = 56;
export const EVOLUTION_PAGE_SIZE = 30;
export const EVOLUTION_HEADER_HEIGHT = 44;

/** Reserve a readable record column, then fit as many complete tracks as possible. */
export function evolutionLaneLayout(containerWidth: number, lanes: number, featured = false) {
  if (!featured || lanes <= 4) return { laneWidth: evolutionLaneWidth(containerWidth, lanes, featured) };
  const budget = Math.max(
    84,
    Math.min(containerWidth - 138, Math.max(156, containerWidth * (lanes <= 10 ? 0.49 : 0.34))),
  );
  if (budget >= lanes * 42) {
    return { laneWidth: Math.min(90, Math.floor(budget / lanes)) };
  }
  // One slot is always reserved for the mainline. Use whole slots, even on phones.
  const slots = Math.max(2, Math.floor(budget / (containerWidth < 480 ? 46 : 54)));
  const laneWidth = Math.min(70, Math.floor(budget / slots));
  return { laneWidth, panWidth: slots * laneWidth };
}

// Keep the first four lanes together in a narrow workbench. Wider histories pan
// independently of the records, so their lanes can retain legible labels.
export function evolutionLaneWidth(containerWidth: number, lanes: number, featured = false) {
  if (featured && lanes <= 4) {
    const available = Math.min(containerWidth - 138, 740);
    const proportion = containerWidth >= 580 ? 0.465 : 0.4;
    return Math.max(34, Math.floor(Math.min(available, Math.max(lanes * 44, containerWidth * proportion)) / lanes));
  }
  if (lanes === 1) return 56;
  if (lanes > 4) return containerWidth < 480 ? 52 : 68;
  const preferred = Math.max(containerWidth * 0.34, lanes * 44);
  return Math.max(34, Math.min(88, Math.floor(Math.min(preferred, containerWidth - 114) / lanes)));
}

export type EvolutionGraphNode = {
  event: TaskEvolutionEvent;
  lane: number;
  branchId?: string;
  main: boolean;
  marker: "event" | "fork" | "merge" | "paused" | "ended" | "withdrawn" | "transferred" | "result" | "start";
};
export type EvolutionGraphEdge = {
  id: string;
  from: string;
  to: string | null;
  branchId?: string;
  lane: number;
  kind: "main" | "fork" | "branch" | "merge";
  withdrawn?: boolean;
};
export type EvolutionGraphTopology = {
  nodes: EvolutionGraphNode[];
  edges: EvolutionGraphEdge[];
  lanes: Map<string, number>;
  laneCount: number;
};
export type EvolutionGraphRow =
  | { type: "event"; id: string; node: EvolutionGraphNode; hiddenBefore?: string[] }
  | { type: "gap"; id: string; eventIds: string[] };

export function buildEvolutionGraph(evolution: TaskEvolution): EvolutionGraphTopology {
  // Revision order is authoritative, even when clocks coincide or move backwards.
  const events = [...evolution.events].sort((a, b) => a.revision - b.revision);
  const byId = new Map(events.map((event) => [event.id, event]));
  const latest = events.at(-1)?.revision ?? 0;
  const intervals = evolution.branches
    .map((branch) => {
      const related = events.filter((event) => event.branchId === branch.id);
      const open = branch.status === "planned" || branch.status === "exploring";
      return {
        branch,
        start: byId.get(branch.originEventId)?.revision ?? 0,
        end: open ? latest + 1 : Math.max(...related.map((event) => event.revision), 0),
      };
    })
    .sort((a, b) => a.start - b.start || a.branch.id.localeCompare(b.branch.id));
  const occupied: number[] = [Infinity];
  const lanes = new Map<string, number>();
  for (const interval of intervals) {
    let lane = 1;
    while (occupied[lane] !== undefined && occupied[lane] >= interval.start) lane++;
    occupied[lane] = interval.end;
    lanes.set(interval.branch.id, lane);
  }
  const markers: Partial<Record<TaskEvolutionEvent["kind"], EvolutionGraphNode["marker"]>> = {
    baseline: "start",
    create_branch: "fork",
    submit_result: "result",
    transfer_branch: "transferred",
    adopt_result: "merge",
    withdraw_adoption: "withdrawn",
  };
  const nodes = events.map((event): EvolutionGraphNode => {
    const action = event.command?.action;
    const main = isMainlineEvolutionEvent(event);
    let marker = markers[event.kind] ?? "event";
    if (action?.type === "set_branch_status" && (action.status === "paused" || action.status === "ended"))
      marker = action.status;
    return { event, main, branchId: event.branchId, lane: main ? 0 : (lanes.get(event.branchId!) ?? 0), marker };
  });
  const edges: EvolutionGraphEdge[] = [];
  const main = nodes.filter((node) => node.main);
  for (let i = 1; i < main.length; i++)
    edges.push({
      id: `main:${main[i].event.id}`,
      from: main[i - 1].event.id,
      to: main[i].event.id,
      lane: 0,
      kind: "main",
    });
  if (main.length && evolution.status !== "done")
    edges.push({ id: "main:head", from: main.at(-1)!.event.id, to: null, lane: 0, kind: "main" });
  for (const branch of evolution.branches) {
    if (!byId.has(branch.originEventId)) continue;
    const lane = lanes.get(branch.id)!;
    const commits = nodes.filter((node) => !node.main && node.branchId === branch.id);
    let previous = branch.originEventId;
    for (const [index, commit] of commits.entries()) {
      edges.push({
        id: `branch:${commit.event.id}`,
        from: previous,
        to: commit.event.id,
        branchId: branch.id,
        lane,
        kind: index === 0 ? "fork" : "branch",
      });
      previous = commit.event.id;
    }
    if (branch.status === "planned" || branch.status === "exploring") {
      edges.push({
        id: `head:${branch.id}`,
        from: previous,
        to: null,
        branchId: branch.id,
        lane,
        kind: commits.length ? "branch" : "fork",
      });
    }
  }
  for (const node of nodes) {
    const action = node.event.command?.action;
    // The immutable result version, not the branch's latest activity, is the merge parent.
    if (action?.type === "adopt_result" && byId.has(action.resultId))
      edges.push({
        id: `merge:${node.event.id}`,
        from: action.resultId,
        to: node.event.id,
        branchId: action.branchId,
        lane: lanes.get(action.branchId) ?? 0,
        kind: "merge",
        withdrawn: Boolean(evolution.adoptions.find((adoption) => adoption.id === node.event.id)?.withdrawnBy),
      });
  }
  return { nodes, edges, lanes, laneCount: Math.max(0, ...lanes.values()) + 1 };
}

/**
 * Project the paths that existed at a particular revision, retaining the final
 * lane assignments so tracks don't jump during playback. A decision may have
 * been withdrawn later, and a paused/ended branch may not be closed yet.
 */
export function evolutionPlaybackTopology(
  topology: EvolutionGraphTopology,
  through: number,
  baselineStatus: TaskEvolution["baselineStatus"],
): EvolutionGraphTopology {
  if (through >= (topology.nodes.at(-1)?.event.revision ?? 0)) return topology;
  const present = new Set<string>();
  const withdrawn = new Set<string>();
  const open = new Map<string, EvolutionGraphNode>();
  let main: string | undefined;
  let done = baselineStatus === "done";
  for (const node of topology.nodes) {
    const { event, branchId, marker } = node;
    if (event.revision > through) break;
    present.add(event.id);
    if (node.main) main = event.id;
    if (event.kind === "complete") done = true;
    if (event.kind === "reopen") done = false;
    const action = event.command?.action;
    if (action?.type === "withdraw_adoption") withdrawn.add(action.adoptionId);
    if (!branchId || (node.main && marker !== "fork")) continue;
    if (marker === "paused" || marker === "ended" || marker === "transferred") open.delete(branchId);
    else if (marker === "fork" || action?.type === "set_branch_status" || open.has(branchId)) open.set(branchId, node);
  }
  const edges: EvolutionGraphEdge[] = [];
  for (const edge of topology.edges) {
    if (!edge.to || !present.has(edge.to)) continue;
    edges.push(edge.kind === "merge" ? { ...edge, withdrawn: withdrawn.has(edge.to) } : edge);
  }
  if (main && !done) edges.push({ id: "main:head", kind: "main", from: main, to: null, lane: 0 });
  for (const [branchId, node] of open) {
    edges.push({
      id: `head:${branchId}`,
      from: node.event.id,
      to: null,
      branchId,
      lane: topology.lanes.get(branchId)!,
      kind: node.marker === "fork" ? "fork" : "branch",
    });
  }
  return { ...topology, edges };
}

const ordinaryEvents = new Set(["record_progress", "add_step", "set_step_done"]);
/** Collapsing hides labels, never the topology needed to connect surrounding nodes. */
export function buildEvolutionGraphRows(
  topology: EvolutionGraphTopology,
  showAll: boolean,
  expanded: ReadonlySet<string>,
): EvolutionGraphRow[] {
  const rows: EvolutionGraphRow[] = [];
  let hidden: string[] = [];
  const flush = () => {
    if (hidden.length) rows.push({ type: "gap", id: `gap:${hidden[0]}`, eventIds: hidden });
    hidden = [];
  };
  for (const node of topology.nodes) {
    if (!showAll && ordinaryEvents.has(node.event.kind) && !expanded.has(node.event.id)) hidden.push(node.event.id);
    else {
      flush();
      rows.push({ type: "event", id: node.event.id, node });
    }
  }
  flush();
  return rows.reverse();
}

export type EvolutionGraphPath = {
  edge: EvolutionGraphEdge;
  d: string;
  continuation: boolean;
  openTip?: { x: number; y: number };
};
/** Preserve hidden joints between key rows without spending a preview row on each gap. */
export function compactEvolutionRows(rows: EvolutionGraphRow[]): EvolutionGraphRow[] {
  const compact: EvolutionGraphRow[] = [];
  let hidden: string[] = [];
  for (const row of rows) {
    if (row.type === "gap") hidden.push(...row.eventIds);
    else {
      compact.push({ ...row, hiddenBefore: hidden });
      hidden = [];
    }
  }
  return compact;
}

export function projectEvolutionGraph(
  topology: EvolutionGraphTopology,
  allRows: EvolutionGraphRow[],
  limit: number,
  laneWidth = 64,
  rowHeight = EVOLUTION_ROW_HEIGHT,
  headY = -12,
  firstRow = 0,
  viewport?: { left: number; width: number },
) {
  const rows = allRows.slice(firstRow, firstRow + limit);
  const height = rows.length * rowHeight;
  const width = topology.laneCount * laneWidth;
  const position = new Map<string, { index: number; hidden: boolean }>();
  // Prefix counts use absolute row indices, while path coordinates are relative to the viewport.
  const gapCounts = [0];
  allRows.forEach((row, absoluteIndex) => {
    const index = absoluteIndex - firstRow;
    gapCounts.push(gapCounts[absoluteIndex] + Number(row.type === "gap"));
    if (row.type === "event") {
      position.set(row.id, { index, hidden: false });
      row.hiddenBefore?.forEach((id) => position.set(id, { index: index - 0.5, hidden: true }));
    } else row.eventIds.forEach((id) => position.set(id, { index, hidden: true }));
  });
  const byId = new Map(topology.nodes.map((node) => [node.event.id, node]));
  const curve = line<[number, number]>().curve(curveBumpY);
  const x = (lane: number) => (lane + 0.5) * laneWidth + (lane === 0 ? (viewport?.left ?? 0) : 0);
  // The mainline stays pinned. Clip whole offscreen branches instead of drawing
  // a new fork or merge on top of the pinned column while panning.
  const outside = (lane: number) => {
    if (!viewport || !lane) return 0;
    const center = x(lane) - viewport.left;
    return center < laneWidth + 12 ? -1 : center > viewport.width - 12 ? 1 : 0;
  };
  const paths: EvolutionGraphPath[] = [];
  const mergeTracks = new Map<number, number[]>();
  for (const edge of topology.edges) {
    if (outside(edge.lane)) continue;
    const source = position.get(edge.from);
    const target = edge.to ? position.get(edge.to) : undefined;
    if (!source || (edge.to && !target)) continue;
    if ((firstRow > 0 && source.index < 0) || (source.index >= rows.length && target && target.index >= rows.length))
      continue;
    if (target && source.index === target.index) continue;
    // Keep offscreen coordinates real. Clamping before routing would invent a
    // fork bend at the page boundary instead of clipping the actual old path.
    const sourceY = (source.index + 0.5) * rowHeight;
    const targetY = target ? (target.index + 0.5) * rowHeight : headY;
    const sourceX = x(edge.kind === "main" || edge.kind === "fork" ? (byId.get(edge.from)?.lane ?? 0) : edge.lane);
    const targetX = x(edge.kind === "main" || edge.kind === "merge" ? 0 : edge.lane);
    // A merge may use an older result, with newer branch commits in between.
    // Route beside the branch spine so it cannot appear to adopt those commits.
    const bend = Math.min(44, (sourceY - targetY) * 0.48);
    const points: [number, number][] = [[sourceX, sourceY]];
    if (edge.kind === "fork") {
      const sweep = Math.min(Math.max(44, rowHeight * 0.76), (sourceY - targetY) * 0.92);
      points.push([targetX, sourceY - sweep]);
    } else if (edge.kind === "merge") {
      // Separate overlapping adoptions from the same branch, including partial
      // adoptions of the very same result. Reuse space once a path has ended.
      const tracks = mergeTracks.get(edge.lane) ?? [];
      let slot = tracks.findIndex((end) => end >= sourceY);
      if (slot === -1) slot = tracks.length;
      tracks[slot] = targetY;
      mergeTracks.set(edge.lane, tracks);
      const mergeX = sourceX - laneWidth * [0.42, 0.64, 0.22][slot % 3];
      points.push([mergeX, sourceY - bend], [mergeX, targetY + bend]);
    }
    points.push([targetX, targetY]);
    paths.push({
      edge,
      d: curve(points) ?? "",
      continuation:
        source.index >= rows.length ||
        !target ||
        target.index < 0 ||
        source.hidden ||
        target.hidden ||
        gapCounts[firstRow + source.index + 1] > gapCounts[firstRow + target.index],
      openTip: !target && edge.branchId && targetY >= 0 ? { x: targetX, y: targetY } : undefined,
    });
  }
  return {
    rows,
    paths,
    width,
    height,
    rowHeight,
    viewport,
    x,
    outside,
    remaining: Math.max(0, allRows.length - firstRow - rows.length),
  };
}
