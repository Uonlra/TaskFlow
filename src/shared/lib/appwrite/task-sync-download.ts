import type { SyncDownloadIssue } from "@/features/tasks/types/task-sync.types";
import type { Task } from "@/features/tasks/types/task.types";
import { hasSyncVersion, isSyncTask } from "@/features/tasks/sync/task-sync-record";
import { TaskEvolutionError } from "@/features/tasks/domain/task-evolution";
import { plannedDateSchema } from "@/features/tasks/schemas/task-schema";
import { appwriteTaskRowSchema } from "./schemas/task-row.schema";
import { mapTaskRow } from "./tasks";

// Leave headroom below the deployed function's 4.5 MB JSON response limit.
export const SYNC_RESPONSE_BYTES = 3_500_000;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function readRecord(raw: unknown, taskId: string): Task | SyncDownloadIssue {
  const parsed = appwriteTaskRowSchema.safeParse(raw);
  if (parsed.success && parsed.data.$id === taskId) {
    try {
      const task = mapTaskRow(parsed.data);
      if (isSyncTask(task) && hasSyncVersion(task) && plannedDateSchema.safeParse(task.plannedDate).success)
        return task;
    } catch (error) {
      if (!(error instanceof TaskEvolutionError)) throw error;
    }
  }
  return { taskId, reason: "invalid" };
}

export function makeSyncDownloadPage({
  accountId,
  watermark,
  recover,
  rows,
  hasMore,
}: {
  accountId: string;
  watermark?: string | null;
  recover: boolean;
  rows: { $id: string }[];
  hasMore: boolean;
}) {
  const tasks: Task[] = [];
  const issues: SyncDownloadIssue[] = [];
  const envelope = (nextCursor: string | null) => ({
    accountId,
    watermark,
    nextCursor,
    tasks: [] as Task[],
    ...(recover && { issues: [] as SyncDownloadIssue[] }),
  });
  let entriesBytes = 0;
  let lastExamined: string | null = null;
  let nextCursor: string | null = null;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    let record = readRecord(row, row.$id);
    const cursor = index < rows.length - 1 || hasMore ? row.$id : null;
    const overhead = bytes(envelope(cursor));
    let recordBytes = bytes(record) + 1; // Reserve a comma for either array.
    if (overhead + recordBytes > SYNC_RESPONSE_BYTES) {
      record = { taskId: row.$id, reason: "too_large" };
      recordBytes = bytes(record) + 1;
    }
    if (overhead + entriesBytes + recordBytes > SYNC_RESPONSE_BYTES) {
      nextCursor = lastExamined;
      break;
    }
    if ("reason" in record) {
      // Earlier clients cannot remember excluded rows. Do not let them advance past one.
      if (!recover) throw new TaskEvolutionError("invalid", "存在暂时无法读取的任务，请更新桌面应用后重试。");
      issues.push(record);
    } else {
      tasks.push(record);
    }
    entriesBytes += recordBytes;
    lastExamined = row.$id;
    nextCursor = cursor;
  }
  return { ...envelope(nextCursor), tasks, ...(recover && { issues }) };
}

export function retrySyncDownload(accountId: string, taskId: string, raw?: unknown) {
  if (raw === undefined) return { accountId, retryTask: taskId, issue: { taskId, reason: "unavailable" } };
  const record = readRecord(raw, taskId);
  if ("reason" in record) return { accountId, retryTask: taskId, issue: record };
  const response = { accountId, retryTask: taskId, task: record };
  if (bytes(response) > SYNC_RESPONSE_BYTES)
    return { accountId, retryTask: taskId, issue: { taskId, reason: "too_large" } };
  return response;
}
