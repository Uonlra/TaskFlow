import { useEffect, useState, type CSSProperties, type RefObject } from "react";
import type { EvolutionGraphNode } from "@/features/tasks/utils/task-evolution-graph";
import { ArrowUpToLine, ChevronLeft, ChevronRight, Pause, Play, RotateCcw, X } from "lucide-react";

type Frame = { index: number; running: boolean; lastEvent: string };

// The playhead is a reading position in revision order. Never replay writes or
// substitute a historical version for the editable task in the side panel.
export function useEvolutionPlayback(lastEvent: string, count: number, suspended: boolean) {
  const [frame, setFrame] = useState<Frame>();
  const current = frame?.lastEvent === lastEvent ? frame : undefined;
  const index = current?.index;
  const running = Boolean(current?.running && !suspended);
  const atEnd = index === count - 1;

  function seek(index: number) {
    setFrame({ index: Math.max(0, Math.min(count - 1, index)), running: false, lastEvent });
  }
  function toggle() {
    setFrame({ index: index === undefined || atEnd ? 0 : index, running: !running, lastEvent });
  }
  function close() {
    setFrame(undefined);
  }

  useEffect(() => {
    if (!running || index === undefined) return;
    const timer = window.setTimeout(() => {
      setFrame({ index: index + 1, running: index + 1 < count - 1, lastEvent });
    }, 1450);
    const onVisibilityChange = () => {
      if (document.hidden) {
        window.clearTimeout(timer);
        setFrame({ index, running: false, lastEvent });
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [running, index, lastEvent, count]);

  return { index, running, atEnd, count, seek, toggle, close, suspended };
}

type Player = ReturnType<typeof useEvolutionPlayback>;

export function TaskEvolutionPlayback({
  player,
  trigger,
  onLatest,
  nodes,
  caption,
  color,
}: {
  player: Player;
  trigger: RefObject<HTMLButtonElement | null>;
  onLatest: () => void;
  nodes: EvolutionGraphNode[];
  caption: (index: number) => string;
  color: (branchId?: string) => string;
}) {
  const { index, count, running, atEnd, toggle, close, seek, suspended } = player;
  const [preview, setPreview] = useState<number>();
  const started = index !== undefined;
  const position = index ?? count - 1;
  const label = !started ? "回放演进" : running ? "暂停回放" : atEnd ? "重新播放" : "继续回放";
  const Icon = running ? Pause : atEnd ? RotateCcw : Play;
  const percent = (index: number) => `${(index / (count - 1)) * 100}%`;
  const previewIndex = preview !== undefined && preview < count ? preview : undefined;
  // Render at most 24 ticks. The range still addresses every single event.
  const interval = Math.max(1, Math.ceil((count - 1) / 23));

  return (
    <div
      className="task-tree-player"
      role="group"
      aria-label="演进回放"
      data-active={started || undefined}
      style={
        { "--frame-color": color(nodes[position].branchId), "--frame-progress": percent(position) } as CSSProperties
      }
    >
      <button
        className="task-tree-play"
        type="button"
        ref={trigger}
        aria-label={label}
        title={label}
        onClick={toggle}
        disabled={suspended}
      >
        <span>
          <Icon size={14} fill={atEnd ? "none" : "currentColor"} aria-hidden="true" />
        </span>
        <strong>{label}</strong>
      </button>
      <div className="task-tree-player-track">
        <span className="task-tree-ticks" aria-hidden="true">
          {nodes.map((node, tick) =>
            tick === position || (tick % interval !== 0 && tick !== count - 1) ? null : (
              <i
                key={node.event.id}
                data-future={tick > position || undefined}
                style={{ left: percent(tick), "--tick-color": color(node.branchId) } as CSSProperties}
              />
            ),
          )}
        </span>
        {previewIndex !== undefined && (
          <span
            className="task-tree-player-preview"
            aria-hidden="true"
            style={{ "--tick-position": percent(previewIndex) } as CSSProperties}
          >
            {caption(previewIndex)}
          </span>
        )}
        <input
          aria-label="演进回放进度"
          aria-valuetext={`第 ${position + 1} 条，共 ${count} 条。 ${caption(position)}`}
          type="range"
          min={0}
          max={count - 1}
          value={position}
          onChange={(event) => seek(event.currentTarget.valueAsNumber)}
          onPointerMove={(event) => {
            if (event.pointerType !== "mouse") return;
            const rect = event.currentTarget.getBoundingClientRect();
            const progress = Math.min(1, Math.max(0, (event.clientX - rect.left - 6.5) / Math.max(1, rect.width - 13)));
            setPreview(Math.round(progress * (count - 1)));
          }}
          onPointerLeave={() => setPreview(undefined)}
          onPointerCancel={() => setPreview(undefined)}
          onBlur={() => setPreview(undefined)}
        />
      </div>
      <span className="task-tree-frame-count">
        {position + 1} <span>/ {count}</span>
      </span>
      <div className="task-tree-player-buttons">
        <button
          type="button"
          aria-label="上一帧"
          title="上一帧"
          onClick={() => seek(position - 1)}
          disabled={position === 0}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="下一帧"
          title="下一帧"
          onClick={() => seek(position + 1)}
          disabled={position === count - 1}
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        {started ? (
          <button
            type="button"
            aria-label="退出回放"
            title="退出回放 (Esc)"
            onClick={() => {
              close();
              trigger.current?.focus({ preventScroll: true });
            }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        ) : (
          <button type="button" aria-label="定位最新记录" title="定位最新记录" onClick={onLatest}>
            <ArrowUpToLine size={15} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
