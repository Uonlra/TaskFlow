import { mergeTaskSnapshots, sameTaskContent } from "./task-sync-merge";
import { hasSyncVersion as hasVersion, isSyncTask as isTask, isSyncDownloadIssue } from "./task-sync-record";
import type { Task } from "@/features/tasks/types/task.types";
import { ApiRequestError, requestJson } from "@/shared/lib/api/client";
import {
  getDesktopBridge,
  type DesktopSyncAcknowledgement,
  type DesktopSyncOperation,
} from "@/shared/lib/desktop/bridge";
import { orderTaskTransfers } from "@/features/tasks/utils/task-transfer-order";
import { sameTaskBackupContent } from "@/features/tasks/utils/task-backup";
import type { SyncDownloadIssue, TaskSyncFailureCode } from "@/features/tasks/types/task-sync.types";

type DesktopSyncResult = {
  operationId: string;
  taskId: string;
  status: "applied" | "stale" | "deleted" | "error";
  task?: Task;
  taskDeferred?: true;
  message?: string;
  code?: TaskSyncFailureCode;
};

type DesktopSyncResponse = {
  results: DesktopSyncResult[];
};

const inFlightSyncs = new Map<string, Promise<{ processed: number; failed: number }>>();
const MAX_SYNC_BATCH_BYTES = 2000000;
const MAX_DOWNLOAD_RETRIES = 5;

export async function pullDesktopSyncRecords(
  since?: string | null,
  accountId?: string,
  knownIssues?: SyncDownloadIssue[],
) {
  let watermark: string | undefined;
  const tasks = new Map<string, Task>();
  const issues = new Map<string, SyncDownloadIssue>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const params: string[] = [];
    if (cursor) params.push("cursor=" + encodeURIComponent(cursor));
    if (since !== undefined) params.push("delta=1");
    if (since) params.push("since=" + encodeURIComponent(since));
    if (knownIssues) params.push("recover=1");
    const page: {
      accountId: string;
      tasks: Task[];
      nextCursor: string | null;
      watermark?: string | null;
      issues?: SyncDownloadIssue[];
    } = await requestJson("/api/tasks/sync" + (params.length ? "?" + params.join("&") : ""), { cache: "no-store" });
    if (accountId && page?.accountId !== accountId) throw new Error("无法确认云端账户与当前工作区一致，已停止导入。");
    if (
      !Array.isArray(page?.tasks) ||
      !page.tasks.every(isTask) ||
      (since !== undefined && !page.tasks.every(hasVersion)) ||
      (page.issues !== undefined &&
        (!knownIssues || !Array.isArray(page.issues) || !page.issues.every(isSyncDownloadIssue))) ||
      !(page.nextCursor === null || (typeof page.nextCursor === "string" && page.nextCursor.length > 0))
    ) {
      throw new Error("同步记录格式不正确。");
    }
    if (!cursor && page.watermark) watermark = page.watermark;
    for (const task of page.tasks) {
      issues.delete(task.id);
      tasks.set(task.id, task);
    }
    for (const issue of page.issues ?? []) {
      tasks.delete(issue.taskId);
      issues.set(issue.taskId, issue);
    }
    cursor = page.nextCursor;
    if (cursor && cursors.has(cursor)) throw new Error("同步分页游标没有前进。");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  if (accountId && knownIssues) {
    const retry = knownIssues
      .filter(({ taskId }) => !tasks.has(taskId) && !issues.has(taskId))
      .slice(0, MAX_DOWNLOAD_RETRIES);
    for (const previous of retry) {
      try {
        const record = await readSyncDownloadRecord(accountId, previous.taskId);
        if ("reason" in record) issues.set(record.taskId, record);
        else tasks.set(record.id, record);
      } catch (error) {
        // A temporary retry failure does not block unrelated pages. Keep the ID and rotate it
        // behind other issues for the next manual sync. A session mismatch still stops import.
        if (
          error instanceof TypeError ||
          (error instanceof ApiRequestError && (error.status >= 500 || error.status === 429))
        ) {
          issues.set(previous.taskId, previous);
        } else {
          throw error;
        }
      }
    }
  }
  return { tasks: [...tasks.values()], watermark, ...(knownIssues && { issues: [...issues.values()] }) };
}

async function readSyncDownloadRecord(accountId: string, taskId: string): Promise<Task | SyncDownloadIssue> {
  const response = await requestJson<{ accountId: string; retryTask: string; task?: unknown; issue?: unknown }>(
    "/api/tasks/sync?recover=1&retryTask=" + encodeURIComponent(taskId),
    { cache: "no-store" },
  );
  if (response?.accountId !== accountId) throw new Error("无法确认云端账户与当前工作区一致，已停止导入。");
  if (response.retryTask === taskId) {
    if (isTask(response.task) && hasVersion(response.task) && response.task.id === taskId) return response.task;
    if (isSyncDownloadIssue(response.issue) && response.issue.taskId === taskId) return response.issue;
  }
  throw new Error("同步服务未返回指定任务的版本。");
}

export function flushDesktopSyncQueue(accountId: string) {
  const existing = inFlightSyncs.get(accountId);
  if (existing) return existing;

  const sync = runDesktopSyncQueue(accountId);
  inFlightSyncs.set(accountId, sync);
  const clearInFlight = () => {
    if (inFlightSyncs.get(accountId) === sync) inFlightSyncs.delete(accountId);
  };
  void sync.then(clearInFlight, clearInFlight);
  return sync;
}

async function runDesktopSyncQueue(accountId: string) {
  const bridge = getDesktopBridge();
  if (!bridge) return { processed: 0, failed: 0 };

  const pending = await bridge.syncQueue.list({ accountId, limit: 50 });
  const operations: DesktopSyncOperation[] = [];
  let batchBytes = 0;
  for (const operation of orderTaskTransfers(pending)) {
    const size = new TextEncoder().encode(JSON.stringify(operation)).length;
    if (operations.length && batchBytes + size > MAX_SYNC_BATCH_BYTES) break;
    operations.push(operation);
    batchBytes += size;
  }
  if (!operations.length) return { processed: 0, failed: 0 };

  let payload: DesktopSyncResponse;
  try {
    payload = await requestJson<DesktopSyncResponse>("/api/tasks/sync", {
      method: "POST",
      // Older servers strip unknown task fields. They reject this operation before acknowledging a lost date.
      body: {
        operations: operations.map((op) =>
          op.restoredFromBackup
            ? { ...op, operation: op.operation === "delete" ? "checkedRestoreDelete" : "checkedRestore" }
            : op.baseUpdatedAt !== undefined
              ? { ...op, operation: op.operation === "delete" ? "checkedDelete" : "checkedUpsert" }
              : op.operation === "upsert" && op.payload && typeof op.payload === "object" && "plannedDate" in op.payload
                ? { ...op, operation: "upsertWithPlan" }
                : op,
        ),
      },
    });
  } catch (error) {
    await recordFailures(bridge, accountId, operations, error);
    throw error;
  }

  const resultByOperationId = new Map<string, DesktopSyncResult | null>();
  for (const result of Array.isArray(payload?.results) ? payload.results : []) {
    if (typeof result?.operationId !== "string") continue;
    resultByOperationId.set(result.operationId, resultByOperationId.has(result.operationId) ? null : result);
  }
  const acknowledged: DesktopSyncAcknowledgement[] = [];
  const failures: Array<{ operationId: string; message?: string; code?: TaskSyncFailureCode; remote?: Task }> = [];
  const remoteTasks: Task[] = [];

  for (const operation of operations) {
    let result = resultByOperationId.get(operation.operationId);
    if (result?.taskDeferred && result.taskId === operation.taskId) {
      try {
        const record = await readSyncDownloadRecord(accountId, operation.taskId);
        if (!("reason" in record)) result = { ...result, task: record };
      } catch {
        // The write may already be committed. Never clear the queue without a verified snapshot.
      }
    }
    if (!result || !isSuccessfulStatus(result.status)) {
      failures.push({
        operationId: operation.operationId,
        message: result?.message ?? "同步服务未返回结果。",
        ...(result?.code ? { code: result.code } : {}),
        ...(result?.code === "conflict" &&
        result.taskId === operation.taskId &&
        isTask(result.task) &&
        result.task.id === operation.taskId &&
        hasVersion(result.task)
          ? { remote: result.task }
          : {}),
      });
      continue;
    }

    if (result.status === "stale" || operation.baseUpdatedAt !== undefined) {
      if (
        !isTask(result.task) ||
        result.task.id !== operation.taskId ||
        result.taskId !== operation.taskId ||
        !hasVersion(result.task)
      ) {
        failures.push({ operationId: operation.operationId, message: "缺少有效的云端版本，已保留本地修改。" });
        continue;
      }
      if (!matchesSnapshot(operation, result.task, result.status)) {
        failures.push({
          operationId: operation.operationId,
          code: "conflict",
          remote: result.task,
          message: "云端版本已变化，请对比两端修改。",
        });
        continue;
      }
    }
    acknowledged.push({
      operationId: operation.operationId,
      ...(operation.baseUpdatedAt !== undefined && isTask(operation.payload) ? { submitted: operation.payload } : {}),
      ...(operation.restoredFromBackup ? { restoredFromBackup: true } : {}),
    });
    if (result.task && isTask(result.task)) remoteTasks.push(result.task);
  }

  if (bridge.syncQueue.settle) {
    try {
      await bridge.syncQueue.settle({ accountId, operations: acknowledged, tasks: remoteTasks });
    } catch (error) {
      await recordFailures(bridge, accountId, operations, error);
      throw error;
    }
  } else {
    if (
      remoteTasks.some((task) => task.evolution) ||
      operations.some(
        (operation) => operation.payload && typeof operation.payload === "object" && "evolution" in operation.payload,
      )
    ) {
      throw new Error("请更新桌面应用后同步探索记录。");
    }
    if (acknowledged.length) {
      await bridge.syncQueue.acknowledge({ accountId, operations: acknowledged });
    }

    if (remoteTasks.length) {
      await bridge.localTasks.upsert({ accountId, tasks: remoteTasks });
    }
  }

  if (failures.length) {
    await bridge.syncQueue.fail({ accountId, failures });
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("taskflow:sync-state-changed"));

  return { processed: acknowledged.length, failed: failures.length };
}

async function recordFailures(
  bridge: NonNullable<ReturnType<typeof getDesktopBridge>>,
  accountId: string,
  operations: DesktopSyncOperation[],
  error: unknown,
) {
  const message = error instanceof Error ? error.message : "同步请求失败。";
  await bridge.syncQueue
    .fail({
      accountId,
      failures: operations.map((operation) => ({ operationId: operation.operationId, message })),
    })
    .catch(() => undefined);
}

// A lost response may replay a successful write. Compare user data, ignoring server timestamps.
function matchesSnapshot(operation: DesktopSyncOperation, remote: Task, status: DesktopSyncResult["status"]) {
  const local = operation.payload;
  if (!isTask(local) || local.id !== remote.id || Boolean(remote.deletedAt) !== (operation.operation === "delete"))
    return false;
  if (status !== "stale" && (status === "deleted") !== Boolean(remote.deletedAt)) return false;
  if (operation.restoredFromBackup) return sameTaskBackupContent(local, remote);
  if (sameTaskContent(local, remote)) return true;
  // A merge may include unrelated remote edits, but must include every local change.
  if (status !== "applied" || !operation.base) return false;
  const merged = mergeTaskSnapshots(operation.base, local, remote, operation.touchedFields);
  return merged !== null && sameTaskContent(merged, remote);
}

function isSuccessfulStatus(
  status: DesktopSyncResult["status"] | undefined,
): status is "applied" | "stale" | "deleted" {
  return status === "applied" || status === "stale" || status === "deleted";
}
