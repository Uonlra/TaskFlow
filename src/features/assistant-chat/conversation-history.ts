import {
  draftToolPart,
  originalThreadId,
  type AssistantSessionSnapshot,
  type AssistantThread,
} from "./session-snapshot";
import { taskReferencePattern } from "./task-references";

export type ThreadAction =
  | { type: "new"; keepDraft?: boolean; taskId?: string }
  | { type: "discuss"; taskId: string; keepDraft?: boolean }
  | { type: "open"; id: string; keepDraft?: boolean }
  | { type: "rename"; id: string; title: string }
  | { type: "delete"; id: string };

function currentThread({
  id = originalThreadId,
  messages,
  drafts,
  title,
  updatedAt,
  topicTaskId,
}: AssistantSessionSnapshot): AssistantThread {
  return { id, messages, drafts, title, updatedAt, topicTaskId };
}

export function threadTitle(thread: AssistantThread) {
  if (thread.title) return thread.title;
  const prompt = thread.messages.find(({ role }) => role === "user")?.parts.find((part) => part.type === "text");
  return (
    prompt?.text.trim().replace(/\s+/g, " ").slice(0, 48) || (thread.messages.length ? "历史对话" : "未发送的草稿")
  );
}

type Match = { kind: string; before: string; hit: string; after: string };
type Result = AssistantThread & { match?: Match };

// Walk the displayed fields only. An edited or discarded draft supersedes the model's proposal.
function* searchableFields(thread: AssistantThread): Generator<[string, string]> {
  yield ["标题", threadTitle(thread)];
  for (let i = thread.messages.length - 1; i >= 0; i--) {
    const { role, parts, metadata } = thread.messages[i];
    for (const part of parts) {
      if (part.type === "text") {
        yield role === "assistant"
          ? [
              "回复",
              part.text
                .replace(taskReferencePattern, "")
                .replace(/^[|: \t-]+$/gm, " ")
                .replace(/^#{1,6}\s+|\*\*|\x60|\|/gm, " ")
                .replace(/\s+/g, " ")
                .trim(),
            ]
          : ["提问", part.text];
      } else if (part.type === draftToolPart && part.state === "output-available") {
        for (const draft of part.output.drafts) {
          const record = thread.drafts[draft.id];
          if (record?.state.status === "discarded") continue;
          const fields = record?.fields ?? draft;
          yield ["草稿", fields.title];
          yield ["草稿", fields.description];
        }
      }
    }
    for (const ref of metadata?.taskReferences ?? []) yield [ref.eventId ? "记录" : "任务", ref.title];
    const summary = metadata?.evolutionSummary;
    if (summary) {
      yield ["任务", summary.taskTitle];
      yield ["演进", summary.line];
      for (const event of summary.events) yield ["演进", `${event.branch ?? ""} ${event.title} ${event.detail}`.trim()];
    }
    const comparison = metadata?.branchComparison;
    if (comparison) {
      yield ["任务", comparison.taskTitle];
      for (const branch of comparison.branches) {
        yield ["分支", branch.label];
        for (const group of [branch.progress, branch.results, branch.decisions]) {
          for (const event of group.events) yield ["分支", `${event.title} ${event.detail}`];
        }
      }
    }
  }
}

function matchThread(thread: AssistantThread, term: string): Match | undefined {
  for (const [kind, text] of searchableFields(thread)) {
    const index = text.toLocaleLowerCase().indexOf(term);
    if (index < 0) continue;
    const start = kind === "标题" ? 0 : Math.max(0, index - 8);
    const end = index + term.length;
    return {
      kind,
      before: (start > 0 ? "…" : "") + text.slice(start, index),
      hit: text.slice(index, end),
      after: text.slice(end, end + 80),
    };
  }
}

export function findThreads(snapshot: AssistantSessionSnapshot, search: string): Result[] {
  const term = search.trim().toLocaleLowerCase();
  const threads = [...(snapshot.history ?? [])];
  if (snapshot.messages.length) threads.unshift(currentThread(snapshot));
  const matches = term
    ? threads.flatMap((thread) => {
        const match = matchThread(thread, term);
        return match ? [{ ...thread, match }] : [];
      })
    : threads;
  return matches.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}

function blankThread(): AssistantThread {
  return { id: crypto.randomUUID(), messages: [], drafts: {} };
}

export function changeThread(snapshot: AssistantSessionSnapshot, action: ThreadAction): AssistantSessionSnapshot {
  const current = currentThread(snapshot);
  const history = snapshot.history ?? [];
  if (action.type === "rename") {
    const title = action.title.trim();
    if (!title || title.length > 80) return snapshot;
    if (action.id === current.id) return { ...snapshot, title };
    return { ...snapshot, history: history.map((entry) => (entry.id === action.id ? { ...entry, title } : entry)) };
  }
  if (action.type === "delete") {
    if (action.id === current.id) return { ...blankThread(), history };
    return { ...snapshot, history: history.filter(({ id }) => id !== action.id) };
  }
  // An explicit task-detail link must never feed a different conversation to the model.
  // A topic is a navigation hint only. Consent is never stored with the thread.
  if (action.type === "discuss" && current.topicTaskId === action.taskId) return snapshot;
  const target =
    action.type === "open"
      ? history.find(({ id }) => id === action.id)
      : (action.type === "discuss" && history.find((entry) => entry.topicTaskId === action.taskId)) || {
          ...blankThread(),
          topicTaskId: action.taskId,
        };
  if (!target) return snapshot;
  const remaining = history.filter(({ id }) => id !== target.id);
  if (current.messages.length || action.keepDraft) remaining.unshift(current);
  return { ...target, history: remaining };
}
