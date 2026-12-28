import { z } from "zod";

import type { Task } from "@/features/tasks/types/task.types";
import { ROUTES } from "@/shared/lib/constants/routes";

export type FocusedAssistantTask = {
  id: string;
  title: string;
  branches: { id: string; title: string }[];
};

export type PlanningTask = Pick<Task, "id" | "title" | "status" | "priority" | "dueDate" | "plannedDate">;
export const taskContextLimit = 30;

export const focusedTaskQuery = "task";
export const focusedTaskIdSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/);

export function toFocusedAssistantTask(task: Task): FocusedAssistantTask {
  return {
    id: task.id,
    title: task.title,
    branches: task.evolution?.branches.map(({ id, title }) => ({ id, title: title.slice(0, 160) })) ?? [],
  };
}

export function buildTaskDiscussionHref(taskId: string) {
  return `${ROUTES.assistant}?${new URLSearchParams({ [focusedTaskQuery]: taskId })}`;
}
