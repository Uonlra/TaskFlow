import { initialOrbitView, maxOrbitZoom, minOrbitZoom, orbitFrontRotation, type OrbitView } from "./orbit-layout";

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const axes = ["rotation", "tilt", "zoom"] as const;
const tolerance = { rotation: 0.01, tilt: 0.001, zoom: 0.012 };
const glideRate = 15;

type Turn = Pick<OrbitView, "rotation" | "tilt">;
type TurnPath = { from: Turn; elapsed: number; duration: number };

export function createOrbitMotion() {
  return {
    view: { ...initialOrbitView },
    target: { ...initialOrbitView },
    speed: { rotation: 0, tilt: 0, zoom: 0 },
    gliding: false,
    path: null as TurnPath | null,
  };
}

type Motion = ReturnType<typeof createOrbitMotion>;

// Follow the pointer directly, also when interrupting a turn. Zoom can
// finish independently while the user is dragging the gallery.
export function placeOrbit(motion: Motion, { rotation, tilt }: Turn) {
  motion.path = null;
  motion.gliding = false;
  motion.view.rotation = motion.target.rotation = rotation;
  motion.view.tilt = motion.target.tilt = clamp(tilt, -1, 1);
  motion.speed.rotation = motion.speed.tilt = 0;
}

export function steerOrbit(motion: Motion, delta: Partial<OrbitView>) {
  const { target } = motion;
  if (delta.rotation || delta.tilt) {
    if (motion.gliding || motion.path) {
      // Looking up or down mid-turn must not strand the gallery between slots.
      const destination = target.rotation;
      placeOrbit(motion, motion.view);
      if (!delta.rotation) target.rotation = destination;
    }
    target.rotation += delta.rotation ?? 0;
    target.tilt = clamp(target.tilt + (delta.tilt ?? 0), -1, 1);
  }
  if (delta.zoom) target.zoom = clamp(target.zoom + delta.zoom, minOrbitZoom, maxOrbitZoom);
}

// Express the current pose within half a revolution of the destination.
// This also works after many full turns or an interrupted camera move.
function turnTo(motion: Motion, rotation: number, tilt: number, baseMs: number) {
  const { view, target, speed } = motion;
  let delta = (view.rotation - rotation) % 360;
  if (Math.abs(delta) > 180) delta -= Math.sign(delta) * 360;
  view.rotation = rotation + delta;
  target.rotation = rotation;
  target.tilt = tilt;
  motion.gliding = false;
  speed.rotation = speed.tilt = 0;
  motion.path =
    delta || view.tilt !== tilt
      ? { from: { rotation: view.rotation, tilt: view.tilt }, elapsed: 0, duration: baseMs + 2.2 * Math.abs(delta) }
      : null;
}

export function focusOrbit(motion: Motion, rotation: number) {
  turnTo(motion, rotation, motion.view.tilt, 255);
}

export function resetOrbit(motion: Motion) {
  turnTo(motion, initialOrbitView.rotation, initialOrbitView.tilt, 250);
  motion.target.zoom = initialOrbitView.zoom;
}

export function settleOrbit(motion: Motion) {
  motion.path = null;
  motion.gliding = false;
  motion.view = { ...motion.target };
  motion.speed = { rotation: 0, tilt: 0, zoom: 0 };
}

// Exponentially weight recent pointer samples. Working in seconds keeps the
// release speed independent of both the pointer and display refresh rates.
export function trackTurn(speed: Turn, change: Turn, elapsedMs: number) {
  const dt = Math.max(1, elapsedMs) / 1000;
  const weight = -Math.expm1(-dt / 0.04);
  speed.rotation += (change.rotation / dt - speed.rotation) * weight;
  speed.tilt += (change.tilt / dt - speed.tilt) * weight;
}

// Resolve a flick in card widths, not degrees. A short, fast gesture can
// reach the adjacent card but cannot accidentally skip two tasks.
export function releaseOrbit(motion: Motion, speed: Turn, idleMs: number, count: number) {
  const { target, view } = motion;
  const coast = clamp(1 - Math.max(0, idleMs - 18) / 75, 0, 1);
  const step = 360 / Math.max(1, count);
  const throwSlots = 0.4 * Math.tanh(speed.rotation / (step * 3)) * coast;
  const next = Math.round(-view.rotation / step - throwSlots);
  const slot = count <= 2 ? clamp(next, 0, count - 1) : next;
  const tilt = 0.12 * Math.tanh(speed.tilt / (0.12 * glideRate)) * coast;
  target.rotation = orbitFrontRotation(count, slot);
  target.tilt = clamp(view.tilt + (Math.abs(tilt) > 0.01 ? tilt : 0), -1, 1);
  motion.gliding = true;
  motion.speed.rotation = speed.rotation * coast;
  motion.speed.tilt = (target.tilt - view.tilt) * glideRate;
}

export function advanceOrbit(motion: Motion, elapsedMs: number) {
  const { view, target, speed, path } = motion;
  const dt = Math.max(0, elapsedMs) / 1000;
  // A long turn needs time to cross the foreground without whipping
  // past the viewer. Smoothstep arrives at rest in a finite interval.
  if (path) {
    path.elapsed += Math.max(0, elapsedMs);
    const t = Math.min(1, path.elapsed / path.duration);
    const remaining = 1 - t * t * (3 - 2 * t);
    view.rotation = target.rotation + (path.from.rotation - target.rotation) * remaining;
    view.tilt = target.tilt + (path.from.tilt - target.tilt) * remaining;
    if (t === 1) motion.path = null;
  }

  // Exact solution of a critically damped spring. Limit initial velocity
  // toward a new target so successive wheel or key inputs never overshoot.
  let moving = Boolean(motion.path);
  for (const axis of axes) {
    if (motion.path && axis !== "zoom") continue;
    const error = view[axis] - target[axis];
    const rate = axis === "zoom" ? 30 : motion.gliding ? glideRate : 28;
    const velocity = error === 0 ? 0 : error * clamp(speed[axis] / error, -rate, 0);
    const decay = Math.exp(-rate * dt);
    const slope = velocity + rate * error;
    const remaining = (error + slope * dt) * decay;
    if (Math.abs(remaining) < tolerance[axis]) {
      view[axis] = target[axis];
      speed[axis] = 0;
    } else {
      moving = true;
      view[axis] = target[axis] + remaining;
      speed[axis] = (velocity - rate * slope * dt) * decay;
    }
  }
  if (!moving) motion.gliding = false;
  return moving;
}
