import { getTaskRepository } from "@/features/tasks/repositories/task-repository-selector";
import { readGuestTasks } from "@/features/tasks/store/task-store";
import type { Task } from "@/features/tasks/types/task.types";
import { createTaskExportPayload } from "@/features/tasks/utils/task-transfer";
import { isDesktopRuntime } from "@/shared/lib/desktop/bridge";

export async function exportWorkspaceTasks(userId: string | undefined, signal?: AbortSignal) {
  const tasks = isDesktopRuntime() || userId ? await getTaskRepository(userId).exportAll({ signal }) : readGuestTasks();
  signal?.throwIfAborted();
  downloadTaskBackup(tasks);
  return tasks.length;
}

export function downloadTaskBackup(tasks: Task[]) {
  const payload = createTaskExportPayload(tasks);
  const file = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = `taskflow-tasks-${payload.exportedAt.slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
}
