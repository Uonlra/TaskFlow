export type OrbitSize = { width: number; height: number };
export type OrbitView = { rotation: number; tilt: number; zoom: number };

export const initialOrbitView: OrbitView = { rotation: 0, tilt: 0, zoom: 100 };
export const minOrbitZoom = 80;
export const maxOrbitZoom = 120;

export function orbitCapacity(width: number) {
  return width >= 840 ? 8 : width >= 620 ? 6 : 4;
}

// Both navigation and projection must use the same starting angle, including
// the stagger for even groups and the diagonal layout of a pair.
function orbitStart(width: number, count: number) {
  if (count === 2 && width >= 620) return -133.2;
  return -90 - (count > 2 && count % 2 === 0 ? 180 / count : 0);
}

export function orbitFrontRotation(width: number, count: number, index: number) {
  return 90 - orbitStart(width, count) - (index * 360) / count;
}

// Project a concentric circle into the bounding box of the task orbit.
// At an oblique angle, smaller rings sit closer to the horizon.
function projectRing(radius: number, perspective: number) {
  const ratio = (1 - perspective ** 2) / (1 - (radius * perspective) ** 2);
  return {
    width: radius * Math.sqrt(ratio),
    height: radius * ratio,
    offset: (perspective * (radius ** 2 - 1)) / (1 - (radius * perspective) ** 2),
  };
}

export function orbitLayout({ width, height }: OrbitSize, count: number, view: OrbitView) {
  const compact = width < 620;
  const zoom = view.zoom / 100;
  const hubWidth = compact ? 52 : 168;
  const hubHeight = compact ? 52 : 108;
  const nodeHeight = compact ? 70 : 60;
  const margin = compact ? 10 : 16;
  const gap = 10;
  const perspective = (compact ? 0.09 : 0.155) * zoom * (1 - view.tilt * 0.2);

  // Keep text facing the viewer, with a shallower depth range than the
  // ground plane so the back row remains legible at minimum zoom.
  const labelDepth = perspective * (compact ? 0.6 : 0.55);
  const labelSize = 1 + (zoom - 1) * (compact ? 0.14 : 0.22);
  const maxHeight = (nodeHeight * labelSize) / (1 - labelDepth);
  const maxY = (height - maxHeight) / 2 - margin;
  const spread = 1 - (1.2 - zoom) * (compact ? 0.22 : width < 840 ? 0.28 : 0.44);
  const opening = (view.tilt + 1) / 2;
  const ry = maxY * (0.81 + (zoom - 1) * 0.28 + opening * (0.17 - (zoom - 1) * 0.18));
  const lift = perspective * ry * 0.44;
  const disc = projectRing(0.52 * (1 + (zoom - 1) * 0.74), perspective);
  const hubY = lift + disc.offset * ry;

  // Fit the shortest projected chord and the hub before allowing any
  // individual label to grow. Keep the radii continuous during zoom.
  const scale = Math.sqrt(1 - perspective ** 2);
  const halfStep = Math.PI / Math.max(2, count);
  const chord = (2 * Math.sin(halfStep) * scale) / (1 + perspective * Math.cos(halfStep));
  const usableWidth = width - 2 * margin;
  const fit = (span: number, dy: number, clearance: number) => {
    const fraction = (span / 2) * spread * Math.sqrt(Math.max(0, 1 - (dy / (span * ry)) ** 2));
    return (usableWidth * fraction - clearance) / (1 + fraction);
  };
  const farHeight = (nodeHeight * labelSize) / (1 + labelDepth * Math.cos(halfStep));
  const betweenNodes = fit(chord, farHeight + gap, gap);
  const besideHub = fit(2, maxHeight + hubHeight + 2 * (gap + Math.abs(hubY)), hubWidth + 2 * gap);
  const nodeWidth = Math.min(count <= 2 ? 328 : 222, betweenNodes, besideHub);
  const rx = ((usableWidth - nodeWidth) / 2) * spread;
  const start = ((orbitStart(width, count) + (view.rotation % 360)) * Math.PI) / 180;
  const points = Array.from({ length: count }, (_, index) => {
    const angle = start + (index * 2 * Math.PI) / count;
    const depth = Math.sin(angle);
    const w = 1 - perspective * depth;
    const x = (rx * scale * Math.cos(angle)) / w;
    const y = (ry * (depth - perspective)) / w;
    return { x, y, depth, scale: labelSize / (1 - labelDepth * depth) };
  });

  // Keep long labels at a consistent reading width for as much of a turn
  // as possible. Only narrow individual cards where clearance requires it.
  const column = compact ? 0.4 : count > 6 ? 0.19 : 0.25;
  const labelLimit = count <= 2 ? 328 : Math.min(280, Math.max(compact ? 148 : 182, Math.floor(width * column)));
  const allowance = (dx: number, verticalGap: number) => Math.max(dx, nodeWidth + 5 * Math.max(0, verticalGap - gap));
  const nodes = points.map((point, index) => {
    const { x, y, scale } = point;
    const besideCenter = allowance(
      2 * Math.abs(x) - hubWidth - 2 * gap,
      Math.abs(y - hubY) - (nodeHeight * scale + hubHeight) / 2,
    );
    let room = Math.min(labelLimit * scale, usableWidth - 2 * Math.abs(x), besideCenter);
    for (const [i, other] of points.entries()) {
      if (i === index) continue;
      const between = allowance(
        Math.abs(x - other.x) - gap,
        Math.abs(y - other.y) - (nodeHeight * (scale + other.scale)) / 2,
      );
      room = Math.min(room, between);
    }
    return { ...point, maxWidth: room };
  });
  return {
    rx,
    ry,
    lift,
    nodes,
    nodeHeight,
    hubWidth,
    hubHeight,
    hubY,
    compact,
    disc,
    inner: projectRing(0.76, perspective),
    outer: projectRing(1.21, perspective),
  };
}
