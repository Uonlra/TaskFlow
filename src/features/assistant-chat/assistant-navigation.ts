import { ROUTES } from "@/shared/lib/constants/routes";
import { buildTaskDiscussionHref, focusedTaskIdSchema, focusedTaskQuery } from "./task-focus";

export const assistantReturnQuery = "assistantReturn";

export function buildAssistantSettingsHref(taskId?: string) {
  const returnHref = taskId ? buildTaskDiscussionHref(taskId) : ROUTES.assistant;
  return `${ROUTES.settings}?${new URLSearchParams({ section: "assistant", [assistantReturnQuery]: returnHref })}`;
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
