import { TaskEvolutionError } from "./task-evolution";
import { taskEditValues, type TaskFormValues } from "../schemas/task-schema";
import { mergeTaskFields, type TaskEditField } from "../sync/task-sync-merge";
import type { Task } from "../types/task.types";
import { formatTagsInput, parseTagsInput } from "../utils/task-tags";

export const taskEditLabels: Record<TaskEditField, string> = {
  title: "任务名称",
  description: "备注说明",
  status: "状态",
  priority: "优先级",
  tags: "标签",
  dueDate: "截止日",
  plannedDate: "计划执行日",
};

export class TaskEditConflictError extends TaskEvolutionError {
  constructor(
    readonly fields: TaskEditField[],
    readonly latest: TaskFormValues,
  ) {
    super(
      "conflict",
      `其他位置也修改了${fields.map((key) => taskEditLabels[key]).join("、")}。当前输入已保留，请核对后再保存。`,
    );
  }
}

/** Compare against the row inside the write transaction, including edits from other windows. */
export function mergeOrdinaryTaskEdit(current: Task, input: TaskFormValues): TaskFormValues {
  const base = input.editBase;
  if (!base) return input;
  if (base.id !== current.id) throw new TaskEvolutionError("conflict", "编辑的任务已切换，请重新打开任务。");
  const { merged, conflicts } = mergeTaskFields(
    { ...base, tags: parseTagsInput(base.tags) },
    { ...input, tags: parseTagsInput(input.tags), plannedDate: input.plannedDate ?? base.plannedDate },
    current,
  );
  if (conflicts.length) throw new TaskEditConflictError(conflicts, taskEditValues(current));
  return {
    title: merged.title,
    description: merged.description,
    priority: merged.priority,
    status: merged.status,
    tags: formatTagsInput(merged.tags),
    dueDate: merged.dueDate ?? "",
    plannedDate: merged.plannedDate ?? "",
  };
}
