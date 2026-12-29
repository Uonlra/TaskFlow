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

import {
  initialOrbitView,
  orbitFrontRotation,
  orbitIndex,
  orbitGeometry,
  orbitLayout,
  type OrbitSize,
  type OrbitView,
} from "@/features/dashboard/utils/orbit-layout";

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

// Keep transforms and depth ordering out of React's render loop. Only the
// card crossing the centre updates the keyboard target and position dots.
function projectOrbit(cards: HTMLElement[], size: OrbitSize, view: OrbitView) {
  const { nodes, front } = orbitLayout(size, cards.length, view);
  cards.forEach((card, index) => {
    const { x, y, z, yaw, pitch, scale, opacity, depth } = nodes[index];
    const hidden = opacity <= 0;
    card.toggleAttribute("data-back", hidden);
    if (hidden) return;
    card.style.transform =
      `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, ${z.toFixed(2)}px) ` +
      `rotateY(${yaw.toFixed(2)}deg) rotateX(${pitch.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
    card.style.opacity = opacity.toFixed(3);
    card.style.zIndex = String(Math.round(10 * depth) + 1);
    card.style.setProperty("--orbit-depth", depth.toFixed(4));
  });
  return front;
}

export function useOrbitCamera(spaceRef: RefObject<HTMLDivElement | null>, paused: boolean, onBrowse: () => void) {
  const { size, inView, ready } = useOrbitViewport(spaceRef);
  const immediate = paused || !inView;
  const viewport = useRef(size);
  const cards = useRef<HTMLElement[]>([]);
  const [front, setFront] = useState(0);
  const frontRef = useRef(0);
  const drag = useRef<Drag | null>(null);
  const moved = useRef(false);
  const frame = useRef<number | null>(null);
  const motion = useRef(createOrbitMotion());
  const arrival = useRef<((reached: boolean) => void) | null>(null);
  const [zoom, setZoom] = useState(initialOrbitView.zoom);
  const [dragging, setDragging] = useState(false);

  const draw = useCallback(() => {
    const slot = projectOrbit(cards.current, viewport.current, motion.current.view);
    if (frontRef.current !== slot) {
      frontRef.current = slot;
      setFront(slot);
    }
  }, []);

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
    // Let the gallery settle on a card even if its pending preview was
    // dismissed. A new pointer gesture can still take over at any frame.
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
    const count = cards.current.length;
    placeOrbit(motion.current, {
      rotation: orbitFrontRotation(count, orbitIndex(count, motion.current.view.rotation)),
      tilt: motion.current.view.tilt,
    });
    settleOrbit(motion.current);
    draw();
  }, [cancelFocus, cancelFrame, draw]);

  // Reproject the current pose after resizing or mounting a different group
  // of tasks. A running animation always uses the latest viewport.
  useLayoutEffect(() => {
    const space = spaceRef.current;
    if (!space) return;
    viewport.current = size;
    const { cardWidth, perspective } = orbitGeometry(size.width, 100);
    space.style.setProperty("--orbit-card-width", `${cardWidth}px`);
    space.style.perspective = `${perspective}px`;
    const next = Array.from(space.querySelectorAll<HTMLElement>(".dashboard-empty-orbit__node"));
    const previous = cards.current;
    if (next.length !== previous.length || next.some((node, i) => node !== previous[i])) {
      // Keep the same task centred when it survives a page resize. New
      // pages start on their first task without resetting the user's zoom.
      const retained = next.indexOf(previous[frontRef.current]);
      cards.current = next;
      if (!arrival.current) {
        placeOrbit(motion.current, {
          rotation: orbitFrontRotation(next.length, Math.max(0, retained)),
          tilt: motion.current.view.tilt,
        });
      }
    }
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
  // React only updates when the zoom, drag state or foreground index changes.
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
    // Avoid moving the page when the entire gallery is already visible.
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

  const browse = (index: number) => {
    cancelFocus();
    const count = cards.current.length;
    if (count <= 1) return;
    onBrowse();
    const slot = ((index % count) + count) % count;
    focusOrbit(motion.current, orbitFrontRotation(count, slot));
    schedule();
  };

  const stepBy = (delta: number) => {
    const count = cards.current.length;
    browse(orbitIndex(count, motion.current.target.rotation) + delta);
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
      degreesPerPixel:
        360 /
        Math.max(1, cards.current.length) /
        orbitGeometry(viewport.current.width, motion.current.view.zoom).stride,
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
      onBrowse();
      setDragging(true);
    }
    const { rotation, tilt } = motion.current.view;
    const count = cards.current.length;
    const angle = start.view.rotation + dx * start.degreesPerPixel;
    placeOrbit(motion.current, {
      rotation: count === 1 ? Math.tanh(angle / 360) * 65 : count === 2 ? Math.min(0, Math.max(-180, angle)) : angle,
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
    if (!moved.current) {
      if (event.target === event.currentTarget) {
        browse(frontRef.current);
      }
      return;
    }
    if (event.type === "pointercancel") {
      // A vertical pan or pinch belongs to the browser.
      placeOrbit(motion.current, start.view);
    } else {
      const elapsed = event.type === "pointerup" && !immediate ? event.timeStamp - start.lastTime : Infinity;
      releaseOrbit(motion.current, start.speed, elapsed, cards.current.length);
    }
    setDragging(false);
    schedule();
  };

  const reset = () => {
    cancelFocus();
    onBrowse();
    drag.current = null;
    setDragging(false);
    resetOrbit(motion.current);
    setZoom(initialOrbitView.zoom);
    schedule();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || drag.current) return;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
        stepBy(event.key === "ArrowLeft" ? -1 : 1);
        if (event.target !== event.currentTarget) event.currentTarget.focus({ preventScroll: true });
        break;
      case "Enter":
      case " ":
        if (event.target !== event.currentTarget) return;
        cards.current[orbitIndex(cards.current.length, motion.current.target.rotation)]?.click();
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
    front,
    browse,
    stepBy,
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
