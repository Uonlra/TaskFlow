"use client";

import { BotMessageSquare } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, type PointerEvent, type RefObject } from "react";
import styles from "./task-assistant-bubble.module.css";

export type BubblePosition = { x: number; y: number };
export const ASSISTANT_BUBBLE_SIZE = 52;
const positionKey = "taskflow:assistant:bubble-position";
const dragThreshold = 6;

type Props = {
  open: boolean;
  onOpen: () => void;
  onPositionChange: (center: BubblePosition) => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
};

type Gesture = {
  pointerId: number;
  start: BubblePosition;
  origin: BubblePosition;
  moved: boolean;
};

function readPosition(): BubblePosition | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(positionKey) ?? "null");
    if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) return { x: saved.x, y: saved.y };
  } catch {
    // A blocked or invalid preference falls back to the default corner.
  }
  return null;
}

function clampCenter(value: number, start: number, end: number) {
  const radius = ASSISTANT_BUBBLE_SIZE / 2;
  if (end - start < ASSISTANT_BUBBLE_SIZE) return (start + end) / 2;
  return Math.min(end - radius, Math.max(start + radius, value));
}

export function TaskAssistantBubble({ open, onOpen, onPositionChange, buttonRef }: Props) {
  const areaRef = useRef<HTMLDivElement>(null);
  const position = useRef<BubblePosition>({ x: 0, y: 0 });
  const preferred = useRef<BubblePosition | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);

  const place = useCallback(
    (desired: BubblePosition | null) => {
      const button = buttonRef.current;
      const area = areaRef.current;
      if (!button || !area) return;
      const safeArea = area.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = Math.max(safeArea.left, viewport?.offsetLeft ?? 0);
      const top = Math.max(safeArea.top, viewport?.offsetTop ?? 0);
      const right = Math.min(safeArea.right, viewport ? viewport.offsetLeft + viewport.width : safeArea.right);
      const bottom = Math.min(safeArea.bottom, viewport ? viewport.offsetTop + viewport.height : safeArea.bottom);
      // The initial mobile position clears the bottom navigation. Dragging uses the whole safe area.
      const center = {
        x: clampCenter(desired?.x ?? right - 42, left, right),
        y: clampCenter(desired?.y ?? bottom - (window.innerWidth <= 960 ? 106 : 42), top, bottom),
      };
      button.style.left = `${center.x - safeArea.left}px`;
      button.style.top = `${center.y - safeArea.top}px`;
      position.current = center;
    },
    [buttonRef],
  );

  useLayoutEffect(() => {
    preferred.current = readPosition();
    const fit = () => {
      place(gesture.current ? position.current : preferred.current);
      onPositionChange(position.current);
    };
    fit();
    const viewport = window.visualViewport;
    window.addEventListener("resize", fit);
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    return () => {
      window.removeEventListener("resize", fit);
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
    };
  }, [onPositionChange, place]);

  function rememberPosition() {
    preferred.current = position.current;
    onPositionChange(position.current);
    try {
      window.localStorage.setItem(positionKey, JSON.stringify(position.current));
    } catch {
      // The preference still works for the mounted task workspace.
    }
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const dx = event.clientX - active.start.x;
    const dy = event.clientY - active.start.y;
    if (!active.moved && Math.hypot(dx, dy) < dragThreshold) return;
    active.moved = true;
    place({ x: active.origin.x + dx, y: active.origin.y + dy });
  }

  function cancel(event: PointerEvent<HTMLButtonElement>) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    gesture.current = null;
    suppressClick.current = true;
    place(preferred.current);
    onPositionChange(position.current);
  }

  return (
    <div className={styles.area} ref={areaRef}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.bubble}
        style={{ width: ASSISTANT_BUBBLE_SIZE, height: ASSISTANT_BUBBLE_SIZE }}
        aria-label="AI 助手"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="AI 助手 · 点击打开，拖动移动"
        onPointerDown={(event) => {
          if (open || !event.isPrimary || event.button !== 0 || gesture.current) return;
          suppressClick.current = false;
          gesture.current = {
            pointerId: event.pointerId,
            start: { x: event.clientX, y: event.clientY },
            origin: position.current,
            moved: false,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={move}
        onPointerUp={(event) => {
          const active = gesture.current;
          if (!active || active.pointerId !== event.pointerId) return;
          move(event);
          gesture.current = null;
          const touch = event.pointerType === "touch";
          suppressClick.current = active.moved || touch;
          if (active.moved) {
            rememberPosition();
          } else if (touch) {
            // Some browsers omit the synthesized click immediately after a touch drag.
            event.preventDefault();
            onOpen();
          }
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onClick={(event) => {
          if (!open && (!suppressClick.current || event.detail === 0)) onOpen();
          suppressClick.current = false;
        }}
      >
        <BotMessageSquare size={26} strokeWidth={1.8} aria-hidden="true" />
      </button>
    </div>
  );
}
