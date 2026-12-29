export type OrbitSize = { width: number; height: number };
export type OrbitView = { rotation: number; tilt: number; zoom: number };

export const initialOrbitView: OrbitView = { rotation: 0, tilt: 0, zoom: 100 };
export const minOrbitZoom = 80;
export const maxOrbitZoom = 120;

export function orbitCapacity(width: number) {
  return width >= 840 ? 8 : width >= 620 ? 6 : 4;
}

export function orbitFrontRotation(count: number, index: number) {
  return count > 1 && index !== 0 ? (-index * 360) / count : 0;
}

export function orbitIndex(count: number, rotation: number) {
  if (count < 2) return 0;
  const slot = Math.round((-rotation * count) / 360);
  return ((slot % count) + count) % count;
}

// Width and perspective are stable during a turn. The inward edge of a side
// cover projects closer to the camera, so reserve its gap in screen pixels.
export function orbitGeometry(width: number, zoom: number) {
  const narrow = width < 620;
  const preferred = narrow
    ? Math.min(290, Math.max(204, width * 0.71), width * 0.8)
    : Math.min(380, Math.max(240, width * 0.363));
  const cardWidth = Math.round(preferred);
  const perspective = Math.max(900, width * 1.12);
  const scale = zoom / 100;
  const half = (cardWidth * scale) / 2;
  const gap = narrow ? Math.min(17, width * 0.035) : Math.min(32, width * 0.024);
  const yaw = 24;
  const angle = (yaw * Math.PI) / 180;
  const depth = half * 0.62;
  // Keep both neighbours legible at maximum zoom on tablets.
  const sideScale = narrow ? 0.9 : Math.min(0.9, (width / 2 - gap - half - 4) / (half * 1.52));
  const edge = half * sideScale;
  const stride = (half + gap) * (1 + (depth - edge * Math.sin(angle)) / perspective) + edge * Math.cos(angle);
  return { cardWidth, perspective, scale, sideScale, stride, yaw, depth };
}

export function orbitLayout({ width }: OrbitSize, count: number, view: OrbitView) {
  const { rotation, tilt, zoom } = view;
  const geometry = orbitGeometry(width, zoom);
  const { stride, scale, sideScale, yaw, depth } = geometry;
  const front = orbitIndex(count, rotation);
  // Without a third cover, centre the pair as a whole. The nearer, larger
  // card takes more room. A phone still needs the active card in the middle.
  const pairOffset = count === 2 && width >= 620 ? (-rotation / 180 - 0.5) * stride * 0.8 : 0;
  const nodes = Array.from({ length: count }, (_, index) => {
    // A pair travels between two stops. Larger galleries loop, wrapping
    // only once a card has faded completely out of the viewport.
    let slot = index + ((rotation % 360) * count) / 360;
    if (count > 2) slot -= Math.round(slot / count) * count;
    const distance = Math.abs(slot);
    const side = Math.min(1, distance);
    const fade = Math.max(0, 1 - 2 * (distance - 1));
    return {
      x: slot * stride + pairOffset,
      y: side * (4 - 18 * tilt),
      z: -depth * side,
      yaw: Math.sign(slot) * side * yaw,
      pitch: tilt * 7,
      scale: scale * (1 - (1 - sideScale) * side),
      opacity: (1 - 0.14 * side) * Math.min(1, fade),
      depth: 1 - side,
    };
  });
  return { ...geometry, front, nodes };
}
