import { ROUTES } from "@/shared/lib/constants/routes";
import { assistantComposerStorage } from "./composer-storage";
import type { AssistantSession } from "./assistant-session";
import { inputLimit } from "./conversation-window";
import type { LocalSessionStatus } from "./local-session";
import { focusedTaskQuery } from "./task-focus";

const key = "taskflow.assistant.guest-draft";
const lifetime = 15 * 60_000;

export function guestLoginHref(taskId: string | undefined, message: string) {
  const params = new URLSearchParams();
  if (taskId) params.set(focusedTaskQuery, taskId);
  if (message.trim()) {
    const token = crypto.randomUUID();
    sessionStorage.setItem(key, JSON.stringify({ token, message, expires: Date.now() + lifetime }));
    params.set("resume", token);
  } else {
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* No draft needs to be transferred. */
    }
  }
  const next = params.size ? `${ROUTES.assistant}?${params}` : ROUTES.assistant;
  return `/login?${new URLSearchParams({ next })}`;
}

// A one-time token only. No prompt in the URL, server logs, or sign-in request.
export function restoreGuestDraft(
  token: string,
  accountId: string,
  session: AssistantSession,
  taskId?: string,
): LocalSessionStatus | undefined {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (!draft || draft.token !== token) return;
    if (draft.expires <= Date.now() || typeof draft.message !== "string" || draft.message.length > inputLimit) {
      sessionStorage.removeItem(key);
      return;
    }
    const previous = assistantComposerStorage(accountId, session.threadId).read("draft");
    if (session.initialMessages.length || previous || session.readSnapshot().topicTaskId !== taskId) {
      const status = session.changeThread({ type: "new", taskId, keepDraft: Boolean(previous) });
      if (status !== "available") return status;
    }
    if (!assistantComposerStorage(accountId, session.threadId).write("draft", draft.message)) return "unavailable";
    sessionStorage.removeItem(key);
    const url = new URL(window.location.href);
    url.searchParams.delete("resume");
    window.history.replaceState(window.history.state, "", url);
    return "available";
  } catch {
    return "unavailable";
  }
}
