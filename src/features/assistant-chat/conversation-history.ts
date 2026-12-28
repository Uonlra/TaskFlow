import { originalThreadId, type AssistantSessionSnapshot, type AssistantThread } from "./session-snapshot";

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

export function findThreads(snapshot: AssistantSessionSnapshot, search: string) {
  const term = search.trim().toLocaleLowerCase();
  const threads = [...(snapshot.history ?? [])];
  if (snapshot.messages.length) threads.unshift(currentThread(snapshot));
  return threads
    .filter(
      (thread) =>
        !term ||
        threadTitle(thread).toLocaleLowerCase().includes(term) ||
        thread.messages.some(({ parts }) =>
          parts.some((part) => part.type === "text" && part.text.toLocaleLowerCase().includes(term)),
        ) ||
        Object.values(thread.drafts).some(({ fields }) => fields.title.toLocaleLowerCase().includes(term)),
    )
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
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
