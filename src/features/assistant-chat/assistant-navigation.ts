import { ROUTES } from "@/shared/lib/constants/routes";
import { assistantComposerStorage } from "./composer-storage";
import { buildTaskDiscussionHref, focusedTaskIdSchema, focusedTaskQuery } from "./task-focus";

export const assistantReturnQuery = "assistantReturn";

export function buildAssistantSettingsHref(taskId?: string) {
  const returnHref = taskId ? buildTaskDiscussionHref(taskId) : ROUTES.assistant;
  return `${ROUTES.settings}?${new URLSearchParams({ section: "assistant", [assistantReturnQuery]: returnHref })}`;
}

export type AssistantSettingsLink = { href: string; onNavigate: () => void };

// Keep the tab's return target out of the URL. No prompt, task data or sharing choices are stored.
export function settingsLinkForThread(accountId: string, threadId: string, taskId?: string): AssistantSettingsLink {
  return {
    href: buildAssistantSettingsHref(taskId),
    onNavigate() {
      assistantComposerStorage(accountId).write(
        "settings-return",
        JSON.stringify({ threadId, taskId, at: Date.now() }),
      );
    },
  };
}

export function takeSettingsReturn(accountId: string, taskId?: string): string | undefined {
  const storage = assistantComposerStorage(accountId);
  const raw = storage.read("settings-return");
  if (!raw) return;
  storage.write("settings-return", "");
  try {
    const hint = JSON.parse(raw);
    const age = Date.now() - hint.at;
    if (hint.taskId === taskId && typeof hint.threadId === "string" && age >= 0 && age < 30 * 60_000) {
      return hint.threadId;
    }
  } catch {
    // Invalid, stale or unavailable hints never block normal navigation.
  }
}

export function readAssistantReturnHref(value: string | null) {
  if (value === ROUTES.assistant) return value;
  const prefix = `${ROUTES.assistant}?`;
  if (!value?.startsWith(prefix)) return undefined;
  const taskId = focusedTaskIdSchema.safeParse(new URLSearchParams(value.slice(prefix.length)).get(focusedTaskQuery));
  if (!taskId.success) return undefined;
  const href = buildTaskDiscussionHref(taskId.data);
  return value === href ? href : undefined;
}
