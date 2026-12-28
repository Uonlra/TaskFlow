import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import type { TaskEvolution } from "@/features/tasks/types/task-evolution.types";
import type { EvolutionGraphNode } from "@/features/tasks/utils/task-evolution-graph";
import {
  evolutionSearchEntries,
  findEvolutionEvents,
  type EvolutionMatch,
} from "@/features/tasks/utils/task-evolution-search";

export function useEvolutionSearch(evolution: TaskEvolution, nodes: EvolutionGraphNode[]) {
  const [query, setQuery] = useState<string | null>(null);
  const [position, setPosition] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const open = query !== null;
  const keyword = query?.trim() ?? "";
  const entries = useMemo(() => (open ? evolutionSearchEntries(evolution, nodes) : []), [open, evolution, nodes]);
  const matches = useMemo(() => findEvolutionEvents(entries, keyword), [entries, keyword]);
  const byId = useMemo(() => new Map(matches.map((match) => [match.node.event.id, match])), [matches]);
  const count = matches.length;
  const index = position < count ? position : 0;
  const current: EvolutionMatch | undefined = matches[index];
  function change(value: string | null) {
    setQuery(value);
    setPosition(0);
  }
  function close(restoreFocus = true) {
    change(null);
    if (restoreFocus) requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  function move(delta: number) {
    if (count) setPosition((index + delta + count) % count);
  }
  function shortcut(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    if (open && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (
      !open &&
      event.key === "/" &&
      !(event.target as Element).closest("input, textarea, select, [contenteditable]")
    ) {
      event.preventDefault();
      trigger.current?.click();
    }
  }
  useLayoutEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);
  return { open, input, trigger, query, keyword, index, count, current, byId, change, close, move, shortcut };
}

export function TaskEvolutionSearch({
  search,
  onOpen,
}: {
  search: ReturnType<typeof useEvolutionSearch>;
  onOpen?: () => void;
}) {
  const { open, input, trigger, query, keyword, count, index, change, close, move } = search;
  if (!open)
    return (
      <button
        ref={trigger}
        type="button"
        className="task-tree-mode task-tree-find-trigger"
        title="查找演进记录 (/)"
        aria-label="查找演进记录"
        aria-keyshortcuts="/"
        onClick={() => {
          onOpen?.();
          change("");
        }}
      >
        <Search size={16} aria-hidden="true" />
      </button>
    );
  return (
    <div role="search" aria-label="在任务演进中查找" className="task-tree-find">
      <Search size={16} aria-hidden="true" />
      <input
        ref={input}
        type="search"
        autoComplete="off"
        aria-label="查找演进记录"
        placeholder="查找记录、分支或结论"
        value={query ?? ""}
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey)
            return;
          if (event.key !== "Enter" && event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          move(event.key === "ArrowUp" || (event.key === "Enter" && event.shiftKey) ? -1 : 1);
        }}
      />
      <span role="status" aria-atomic="true" className="task-tree-find-count">
        {keyword && (count ? `${index + 1} / ${count}` : "无结果")}
        {search.current && (
          <span className="visually-hidden">
            ，第 {search.current.index + 1} 条记录，{search.current.title.slice(0, 90)}
          </span>
        )}
      </span>
      <button
        type="button"
        aria-label="上一个匹配"
        title="上一个匹配 (Shift + Enter)"
        disabled={count < 2}
        onClick={() => move(-1)}
      >
        <ChevronUp size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="下一个匹配"
        title="下一个匹配 (Enter)"
        disabled={count < 2}
        onClick={() => move(1)}
      >
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <button type="button" aria-label="关闭查找" title="关闭查找 (Esc)" onClick={() => close()}>
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}

export function MatchText({ match }: { match: EvolutionMatch }) {
  return (
    <>
      {match.before}
      <mark className="task-tree-match">{match.hit}</mark>
      {match.after}
    </>
  );
}
