import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import { addTaskDays, formatTaskDateParam } from "@/features/tasks/utils/task-date-filters";

export const EXAMPLE_TASK_INSTRUCTION = "周五交项目报告，设为高优先级";

export function getExampleTaskDraft(text: string, today = new Date()): TaskFormValues | null {
  if (text.trim() !== EXAMPLE_TASK_INSTRUCTION) return null;

  const daysUntilFriday = (5 - today.getDay() + 7) % 7;
  return {
    title: "交项目报告",
    dueDate: formatTaskDateParam(addTaskDays(today, daysUntilFriday)),
    priority: "high",
    status: "todo",
    description: "",
  };
}
