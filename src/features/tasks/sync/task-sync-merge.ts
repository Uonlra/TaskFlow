import type { Task } from "../types/task.types";

export const TASK_EDIT_FIELDS = [
  "title",
  "description",
  "priority",
  "status",
  "tags",
  "dueDate",
  "plannedDate",
] as const;
export type TaskEditField = (typeof TASK_EDIT_FIELDS)[number];
type TaskFields = Pick<Task, TaskEditField>;

// Dates cleared by the form use "", while imported rows use undefined.
function field(task: TaskFields, key: TaskEditField) {
  return task[key] ?? "";
}

export function changedTaskFields(before: TaskFields, after: TaskFields) {
  return TASK_EDIT_FIELDS.filter((key) => JSON.stringify(field(before, key)) !== JSON.stringify(field(after, key)));
}

export function sameTaskContent(left: Task, right: Task) {
  return (
    left.id === right.id &&
    Boolean(left.deletedAt) === Boolean(right.deletedAt) &&
    changedTaskFields(left, right).length === 0 &&
    JSON.stringify(left.evolution) === JSON.stringify(right.evolution)
  );
}

/** Only merge independent ordinary edits. Never splice divergent event histories. */
export function mergeTaskSnapshots(
  base: Task,
  local: Task,
  remote: Task,
  touchedFields: TaskEditField[] = [],
): Task | null {
  if (base.id !== local.id || base.id !== remote.id || base.deletedAt || local.deletedAt || remote.deletedAt)
    return null;
  if (
    JSON.stringify(base.evolution) !== JSON.stringify(remote.evolution) ||
    JSON.stringify(base.evolution) !== JSON.stringify(local.evolution)
  )
    return null;
  const { merged, conflicts } = mergeTaskFields(base, local, remote, touchedFields);
  return conflicts.length ? null : merged;
}

export function mergeTaskFields<T extends TaskFields>(
  base: TaskFields,
  local: TaskFields,
  remote: T,
  touchedFields: TaskEditField[] = [],
) {
  const merged = { ...remote };
  const conflicts: TaskEditField[] = [];
  // An earlier write may have committed even if the client never received its reply.
  // Reverting that write back to the baseline is still an intentional edit.
  const ours = new Set([...changedTaskFields(base, local), ...touchedFields]);
  const theirs = changedTaskFields(base, remote);
  for (const key of ours) {
    if (theirs.includes(key) && JSON.stringify(field(local, key)) !== JSON.stringify(field(remote, key)))
      conflicts.push(key);
    Object.assign(merged, { [key]: field(local, key) });
  }
  return { merged, conflicts };
}
