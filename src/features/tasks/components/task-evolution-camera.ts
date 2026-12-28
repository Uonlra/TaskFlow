import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";

type Point = { x: number; y: number };
type Size = { width: number; height: number };
type Camera = Point & { scale: number };

export function useTaskEvolutionCamera(graph: Size, latestX: number, focusPoint?: Point, wide = false) {
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [camera, setCamera] = useState<Camera>({ x: 32, y: 32, scale: 1 });
  const [moving, setMoving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const pointers = useRef(new Map<number, Point>());
  const dragged = useRef(false);
  const lastLayout = useRef<string>("");
  const gutter = size.width < 700 ? 28 : 96;
  const maxInitialScale = graph.height <= 420 ? 1.2 : 1;
  const availableWidth = Math.max(1, size.width - gutter);
  const fitScale = Math.min(
    availableWidth / graph.width,
    Math.max(1, size.height - 100) / graph.height,
    maxInitialScale,
  );
  const cropped = wide && graph.width * 0.8 > availableWidth;
  const readingScale = cropped
    ? Math.min(1, availableWidth / Math.min(480, graph.width))
    : Math.min(maxInitialScale, availableWidth / graph.width);
  const minScale = Math.max(0.001, Math.min(0.15, fitScale));
  const clampScale = useCallback((value: number) => Math.max(minScale, Math.min(2.5, value)), [minScale]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const center = useCallback(
    (point: Point, scale?: number) => {
      const element = viewport.current;
      if (!element) return;
      setMoving(true);
      setCamera((current) => {
        const nextScale = scale === undefined ? current.scale : clampScale(scale);
        return {
          x: element.clientWidth / 2 - point.x * nextScale,
          y: element.clientHeight / 2 - point.y * nextScale,
          scale: nextScale,
        };
      });
    },
    [clampScale],
  );

  // Keep the entire rail group together when it fits. On very wide histories
  // start on the active lane, leaving the overview a single Fit action away.
  const half = availableWidth / readingScale / 2;
  const homeX = cropped ? Math.max(half, Math.min(graph.width - half, latestX)) : graph.width / 2;
  const homeY = Math.min(graph.height / 2, Math.max(0, (size.height / 2 - 56) / readingScale));
  const latest = () => center({ x: homeX, y: homeY }, readingScale);
  useLayoutEffect(() => {
    if (!size.width || !size.height) return;
    const layout = [size.width, size.height, graph.width, graph.height].join(":");
    if (lastLayout.current === layout) return;
    const first = !lastLayout.current;
    lastLayout.current = layout;
    const scale = clampScale(readingScale);
    const x = cropped && focusPoint ? Math.max(half, Math.min(graph.width - half, focusPoint.x)) : homeX;
    const y = focusPoint && graph.height * scale > size.height - 100 ? focusPoint.y : homeY;
    setMoving(!first);
    setCamera({ x: size.width / 2 - x * scale, y: size.height / 2 - y * scale, scale });
  }, [graph.width, graph.height, focusPoint, homeX, homeY, clampScale, readingScale, cropped, half, size]);

  const fit = () => center({ x: graph.width / 2, y: graph.height / 2 }, fitScale);

  const zoomAt = useCallback(
    (factor: number, point: Point) => {
      setCamera((current) => {
        const scale = clampScale(current.scale * factor);
        const ratio = scale / current.scale;
        return { scale, x: point.x - (point.x - current.x) * ratio, y: point.y - (point.y - current.y) * ratio };
      });
    },
    [clampScale],
  );

  const zoom = (factor: number) => {
    setMoving(true);
    zoomAt(factor, { x: size.width / 2, y: size.height / 2 });
  };

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
      setMoving(false);
      zoomAt(Math.exp(-delta * 0.002), { x: event.clientX - box.left, y: event.clientY - box.top });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [zoomAt]);

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    if (!pointers.current.size) dragged.current = false;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (!other && !dragged.current && Math.hypot(dx, dy) < 5) return;
    dragged.current = true;
    setMoving(false);
    setDragging(true);
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (other) {
      const rect = event.currentTarget.getBoundingClientRect();
      const distance = Math.hypot(previous.x - other.x, previous.y - other.y);
      if (distance > 1)
        zoomAt(Math.hypot(event.clientX - other.x, event.clientY - other.y) / distance, {
          x: (event.clientX + other.x) / 2 - rect.left,
          y: (event.clientY + other.y) / 2 - rect.top,
        });
    }
    const divisor = other ? 2 : 1;
    setCamera((current) => ({ ...current, x: current.x + dx / divisor, y: current.y + dy / divisor }));
  }

  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
    if (!pointers.current.size) setDragging(false);
  }

  function suppressDragClick(event: MouseEvent<HTMLDivElement>) {
    if (!dragged.current || event.detail === 0) return;
    dragged.current = false;
    event.stopPropagation();
  }

  function pan(x: number, y: number) {
    setMoving(true);
    setCamera((current) => ({ ...current, x: current.x + x, y: current.y + y }));
  }

  return {
    viewport,
    size,
    camera,
    moving,
    dragging,
    suppressDragClick,
    center,
    fit,
    latest,
    zoom,
    pan,
    pointerDown,
    pointerMove,
    pointerEnd,
  };
}
