import type { EvolutionGraphNode } from "./task-evolution-graph";

type RecordNode = { node: EvolutionGraphNode };

/** In a dense view hit areas overlap, so choose the closest dot, not the
 * last SVG element painted. Only inspect rows inside the pointer radius. */
export function overviewPointAt(
  records: RecordNode[],
  pitch: number,
  laneWidth: number,
  x: number,
  y: number,
  radius: number,
) {
  if (pitch <= 0 || laneWidth <= 0) return;
  let best = radius * radius;
  let result: number | undefined;
  const first = Math.max(0, Math.ceil((y - radius) / pitch - 0.5));
  const last = Math.min(records.length - 1, Math.floor((y + radius) / pitch - 0.5));
  for (let index = first; index <= last; index++) {
    const dx = x - (records[index].node.lane + 0.5) * laneWidth;
    const dy = y - (index + 0.5) * pitch;
    const distance = dx * dx + dy * dy;
    if (distance <= best) {
      best = distance;
      result = index;
    }
  }
  return result;
}

function annotationPriority(node: EvolutionGraphNode, index: number, selectedId: string | null, focus: string | null) {
  if (node.event.id === selectedId) return 10;
  if (index === 0 || node.marker === "start") return 8;
  const active = focus === "" ? node.main : focus === node.branchId;
  const weight = active ? 3 : 0;
  if (
    node.marker === "merge" ||
    node.marker === "withdrawn" ||
    node.event.kind === "complete" ||
    node.event.kind === "adjust_goal"
  )
    return weight + 4;
  if (node.marker === "result") return weight + 3;
  return weight + (node.marker === "event" ? 1 : 2);
}

// The graph keeps every event. Only the annotations are sampled, in screen
// space so their hit areas stay separated regardless of zoom and task length.
export function overviewLabels(
  records: RecordNode[],
  pitch: number,
  top: number,
  height: number,
  selectedId: string | null,
  focus: string | null,
) {
  if (pitch <= 0) return [];
  const candidates: { index: number; priority: number }[] = [];
  const start = Math.max(0, Math.ceil((18 - top) / pitch - 0.5));
  const end = Math.min(records.length - 1, Math.floor((height - 18 - top) / pitch - 0.5));
  for (let index = start; index <= end; index++) {
    const priority = annotationPriority(records[index].node, index, selectedId, focus);
    candidates.push({ index, priority });
  }
  const labels: number[] = [];
  const spacing = Math.max(1, Math.ceil(48 / pitch));
  for (const { index } of candidates.sort((a, b) => b.priority - a.priority)) {
    if (!labels.some((other) => Math.abs(other - index) < spacing)) labels.push(index);
  }
  return labels.sort((a, b) => a - b);
}

/** Keep a buffered band around the visible rows while the viewport is panning. */
export function canvasRowWindow(count: number, top: number, pitch: number, height: number) {
  const stride = 16;
  const visible = Math.ceil(height / pitch);
  const length = Math.min(count, Math.max(48, visible + stride * 3));
  const start = Math.min(count - length, Math.max(0, Math.floor(-top / pitch / stride) * stride - stride));
  return { start, length };
}
