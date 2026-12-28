"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";

import { initialOrbitView, orbitLayout, type OrbitSize, type OrbitView } from "@/features/dashboard/utils/orbit-layout";

import {
  advanceOrbit,
  createOrbitMotion,
  focusOrbit,
  placeOrbit,
  releaseOrbit,
  resetOrbit,
  settleOrbit,
  steerOrbit,
  trackTurn,
} from "@/features/dashboard/utils/orbit-motion";

type Drag = {
  pointerId: number;
  x: number;
  y: number;
  view: OrbitView;
  degreesPerPixel: number;
  lastTime: number;
  speed: Pick<OrbitView, "rotation" | "tilt">;
};

function useOrbitViewport(ref: RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({ width: 1000, height: 432 });
  const [visibility, setVisibility] = useState<"unseen" | "visible" | "hidden">("unseen");
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width && height)
        setSize((previous) => (previous.width === width && previous.height === height ? previous : { width, height }));
      if (typeof IntersectionObserver === "undefined") setVisibility("visible");
    };
    measure();
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    resize?.observe(element);
    if (typeof IntersectionObserver === "undefined") return () => resize?.disconnect();
    const observer = new IntersectionObserver(
      ([entry]) => {
        setVisibility((previous) => (entry.isIntersecting ? "visible" : previous === "unseen" ? previous : "hidden"));
      },
      { rootMargin: "100px" },
    );
    observer.observe(element);
    return () => {
      resize?.disconnect();
      observer.disconnect();
    };
  }, [ref]);

  return { size, inView: visibility === "visible", ready: visibility !== "unseen" };
}

// Only the projection changes during motion. React owns content and controls,
// the frame callback owns the coordinates and clipping bounds of each label.
function projectOrbit(root: HTMLDivElement, size: OrbitSize, view: OrbitView) {
  const field = root.querySelector<HTMLElement>(".orbit-field");
  if (!field) return;
  const labels = root.querySelectorAll<HTMLElement>(".dashboard-empty-orbit__node");
  const layout = orbitLayout(size, labels.length, view);
  const transformRing = (ring: typeof layout.disc) =>
    `translateY(${ring.offset * 50}%) scale(${ring.width}, ${ring.height})`;
  // Transform a fixed-size plane. Changing its physical width or height
  // during a turn would reflow the SVG and both animated paths every frame.
  field.style.transform = `translateY(${layout.lift}px) scale(${(2 * layout.rx) / size.width}, ${(2 * layout.ry) / size.height})`;
  field.style.setProperty("--orbit-outer", transformRing(layout.outer));
  field.style.setProperty("--orbit-inner", transformRing(layout.inner));
  field.style.setProperty("--orbit-disc", transformRing(layout.disc));
  field.style.setProperty("--orbit-thickness", `${6.4 - view.tilt * 2.2}%`);
  field.style.setProperty("--orbit-phase", `${view.rotation / 3.6}%`);
  root.style.setProperty("--orbit-node-height", `${layout.nodeHeight}px`);
  root.style.setProperty("--orbit-hub-width", `${layout.hubWidth}px`);
  root.style.setProperty("--orbit-hub-height", `${layout.hubHeight}px`);
  const hub = root.querySelector<HTMLElement>(".dashboard-empty-orbit__center");
  if (hub) hub.style.transform = `translate(-50%, -50%) translateY(${layout.hubY}px)`;
  labels.forEach((label, index) => {
    const { x, y, depth, maxWidth, scale } = layout.nodes[index];
    const width = Math.floor(maxWidth / scale + 0.0001);
    label.style.transform = `translate3d(${x.toFixed(3)}px, ${y.toFixed(3)}px, 0) scale(${scale.toFixed(5)})`;
    label.style.setProperty("--orbit-node-width", `${width}px`);
    label.style.setProperty("--orbit-depth", depth.toFixed(2));
    label.toggleAttribute("data-short", width < 164);
    label.toggleAttribute("data-below", y < layout.hubY);
    const side = x < -layout.rx / 2 ? "left" : x > layout.rx / 2 ? "right" : "center";
    if (label.dataset.side !== side) label.dataset.side = side;
  });
}

export function useOrbitCamera(spaceRef: RefObject<HTMLDivElement | null>, paused: boolean) {
  const { size, inView, ready } = useOrbitViewport(spaceRef);
  const immediate = paused || !inView;
  const viewport = useRef(size);
  const drag = useRef<Drag | null>(null);
  const moved = useRef(false);
  const frame = useRef<number | null>(null);
  const motion = useRef(createOrbitMotion());
  const arrival = useRef<((reached: boolean) => void) | null>(null);
  const [zoom, setZoom] = useState(initialOrbitView.zoom);
  const [dragging, setDragging] = useState(false);

  const draw = useCallback(() => {
    if (spaceRef.current) projectOrbit(spaceRef.current, viewport.current, motion.current.view);
  }, [spaceRef]);

  const finishFocus = useCallback(
    (reached: boolean) => {
      const notify = arrival.current;
      if (!notify) return;
      arrival.current = null;
      spaceRef.current?.removeAttribute("data-focusing");
      notify(reached);
    },
    [spaceRef],
  );

  const cancelFocus = useCallback(() => {
    if (!arrival.current) return;
    placeOrbit(motion.current, motion.current.view);
    finishFocus(false);
  }, [finishFocus]);

  const cancelFrame = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    spaceRef.current?.removeAttribute("data-moving");
  }, [spaceRef]);

  const stop = useCallback(() => {
    cancelFocus();
    cancelFrame();
    placeOrbit(motion.current, motion.current.view);
    settleOrbit(motion.current);
    draw();
  }, [cancelFocus, cancelFrame, draw]);

  // Reproject the current pose after resizing or mounting a different group
  // of tasks. A running animation always uses the latest viewport.
  useLayoutEffect(() => {
    viewport.current = size;
    draw();
  });

  useLayoutEffect(() => {
    if (immediate) stop();
    const onVisibilityChange = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      cancelFrame();
    };
  }, [cancelFrame, immediate, stop]);

  // A single short-lived frame loop serves the pointer, wheel and keys.
  // Only the requested zoom and drag state go through React.
  const schedule = useCallback(() => {
    if (immediate) {
      settleOrbit(motion.current);
      draw();
      finishFocus(true);
      return;
    }
    if (!drag.current) spaceRef.current?.toggleAttribute("data-moving", true);
    if (frame.current !== null) return;
    let previous = performance.now();
    const tick = (time: number) => {
      const moving = advanceOrbit(motion.current, time - previous);
      previous = time;
      draw();
      if (moving) {
        frame.current = requestAnimationFrame(tick);
      } else {
        frame.current = null;
        spaceRef.current?.removeAttribute("data-moving");
        finishFocus(true);
      }
    };
    frame.current = requestAnimationFrame(tick);
  }, [draw, finishFocus, immediate, spaceRef]);

  // The preview follows the last projected frame, independent of frame rate.
  // Only the most recent, uninterrupted request can open a dialog.
  const focusTask = (angle: number, onFinish: (reached: boolean) => void) => {
    // The back arc can be clickable before the foreground is on screen.
    // Leave an already visible orbit and the user's scroll position alone.
    const space = spaceRef.current;
    if (space) {
      const inset = parseFloat(getComputedStyle(space).scrollMarginBlockEnd) || 0;
      if (space.getBoundingClientRect().bottom + inset > window.innerHeight + 1) {
        space.scrollIntoView({ block: "end", behavior: immediate ? "instant" : "smooth" });
      }
    }
    focusOrbit(motion.current, angle);
    arrival.current = onFinish;
    if (!motion.current.path && motion.current.view.zoom === motion.current.target.zoom) {
      draw();
      finishFocus(true);
      return;
    }
    spaceRef.current?.setAttribute("data-focusing", "");
    schedule();
  };

  const retargetFocus = (angle: number) => {
    if (arrival.current && motion.current.target.rotation !== angle) focusOrbit(motion.current, angle);
  };

  const zoomBy = useCallback(
    (delta: number) => {
      cancelFocus();
      steerOrbit(motion.current, { zoom: delta });
      setZoom(Math.round(motion.current.target.zoom));
      schedule();
    },
    [cancelFocus, schedule],
  );

  useEffect(() => {
    const element = spaceRef.current;
    if (!element) return;
    // Respect ordinary scrolling, browser zoom and trackpad pinches. Keep
    // fractional wheel deltas so high-resolution trackpads do not jump.
    const onWheel = (event: WheelEvent) => {
      if (!event.shiftKey || event.ctrlKey || event.metaKey) return;
      const delta = event.deltaY || event.deltaX;
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      const pixels = delta * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.current.height : 1);
      zoomBy(-Math.sign(delta) * Math.min(Math.abs(pixels) / 10, 10));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [spaceRef, zoomBy]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || drag.current) return;
    const element = event.currentTarget;
    if (!element.contains(event.target as Node)) return;
    cancelFocus();
    moved.current = false;
    const button = (event.target as Element).closest("button");
    if (button && !button.hasAttribute("data-orbit-index")) return;
    // Keep the original target for a tap. A drag can start on any task
    // without opening its dialog when the pointer is released.
    const target = button ?? element;
    if (!target.setPointerCapture) return;
    target.setPointerCapture(event.pointerId);
    placeOrbit(motion.current, motion.current.view);
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      view: { ...motion.current.view },
      degreesPerPixel: 300 / viewport.current.width,
      lastTime: event.timeStamp,
      speed: { rotation: 0, tilt: 0 },
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!moved.current) {
      if (Math.hypot(dx, dy) < 6) return;
      moved.current = true;
      setDragging(true);
    }
    const { rotation, tilt } = motion.current.view;
    placeOrbit(motion.current, {
      rotation: start.view.rotation + dx * start.degreesPerPixel,
      tilt: start.view.tilt + dy / 130,
    });
    trackTurn(
      start.speed,
      {
        rotation: motion.current.view.rotation - rotation,
        tilt: motion.current.view.tilt - tilt,
      },
      event.timeStamp - start.lastTime,
    );
    start.lastTime = event.timeStamp;
    schedule();
  };

  const onClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (!moved.current || event.detail === 0 || !event.currentTarget.contains(event.target as Node)) return;
    moved.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || event.pointerId !== start.pointerId) return;
    drag.current = null;
    if (!moved.current) return;
    if (event.type === "pointercancel") {
      // A vertical pan or pinch belongs to the browser.
      placeOrbit(motion.current, start.view);
    } else if (event.type === "pointerup" && !immediate) {
      releaseOrbit(motion.current, start.speed, event.timeStamp - start.lastTime);
    }
    setDragging(false);
    schedule();
  };

  const reset = () => {
    cancelFocus();
    drag.current = null;
    setDragging(false);
    resetOrbit(motion.current);
    setZoom(initialOrbitView.zoom);
    schedule();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.target !== event.currentTarget || drag.current) return;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
        cancelFocus();
        steerOrbit(motion.current, { rotation: event.key === "ArrowLeft" ? -15 : 15 });
        schedule();
        break;
      case "ArrowUp":
      case "ArrowDown":
        cancelFocus();
        steerOrbit(motion.current, { tilt: event.key === "ArrowUp" ? -0.25 : 0.25 });
        schedule();
        break;
      case "+":
      case "=":
        zoomBy(10);
        break;
      case "-":
        zoomBy(-10);
        break;
      case "0":
      case "Home":
        reset();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return {
    size,
    inView,
    ready,
    zoom,
    dragging,
    zoomBy,
    reset,
    stop,
    focusTask,
    retargetFocus,
    cancelFocus,
    bindings: {
      onBlur: cancelFocus,
      onKeyDown,
      onClickCapture,
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onLostPointerCapture: endDrag,
    },
  };
}
