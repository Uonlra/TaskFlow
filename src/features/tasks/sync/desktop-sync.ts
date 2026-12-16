import { mergeTaskSnapshots, sameTaskContent } from "./task-sync-merge";
import { TASK_PRIORITIES, TASK_STATUSES } from "../types/task-values";
import type { Task } from "@/features/tasks/types/task.types";
import { requestJson } from "@/shared/lib/api/client";
import { getDesktopBridge, type DesktopSyncOperation } from "@/shared/lib/desktop/bridge";
import { orderTaskTransfers } from "@/features/tasks/utils/task-transfer-order";
import type { TaskSyncFailureCode } from "@/features/tasks/types/task-sync.types";

type DesktopSyncResult = {
  operationId: string;
  taskId: string;
  status: "applied" | "stale" | "deleted" | "error";
  task?: Task;
  message?: string;
  code?: TaskSyncFailureCode;
};

type DesktopSyncResponse = {
  results: DesktopSyncResult[];
};

const inFlightSyncs = new Map<string, Promise<{ processed: number; failed: number }>>();
const MAX_SYNC_BATCH_BYTES = 2000000;

export async function pullDesktopSyncRecords(since?: string | null, accountId?: string) {
  let watermark: string | undefined;
  const tasks: Task[] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const params: string[] = [];
    if (cursor) params.push("cursor=" + encodeURIComponent(cursor));
    if (since !== undefined) params.push("delta=1");
    if (since) params.push("since=" + encodeURIComponent(since));
    const page: { accountId: string; tasks: Task[]; nextCursor: string | null; watermark?: string | null } =
      await requestJson("/api/tasks/sync" + (params.length ? "?" + params.join("&") : ""), { cache: "no-store" });
    if (accountId && page?.accountId !== accountId) throw new Error("无法确认云端账户与当前工作区一致，已停止导入。");
    if (
      !Array.isArray(page?.tasks) ||
      !page.tasks.every(isTask) ||
      (since !== undefined && !page.tasks.every(hasVersion)) ||
      !(page.nextCursor === null || (typeof page.nextCursor === "string" && page.nextCursor.length > 0))
    ) {
      throw new Error("同步记录格式不正确。");
    }
    if (!cursor && page.watermark) watermark = page.watermark;
    tasks.push(...page.tasks);
    cursor = page.nextCursor;
    if (cursor && cursors.has(cursor)) throw new Error("同步分页游标没有前进。");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return { tasks, watermark };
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
          op.baseUpdatedAt !== undefined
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
  const acknowledged: Array<{ operationId: string; submitted?: Task }> = [];
  const failures: Array<{ operationId: string; message?: string; code?: TaskSyncFailureCode; remote?: Task }> = [];
  const remoteTasks: Task[] = [];

  for (const operation of operations) {
    const result = resultByOperationId.get(operation.operationId);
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
  if (sameTaskContent(local, remote)) return true;
  // A merge may include unrelated remote edits, but must include every local change.
  if (status !== "applied" || !operation.base) return false;
  const merged = mergeTaskSnapshots(operation.base, local, remote, operation.touchedFields);
  return merged !== null && sameTaskContent(merged, remote);
}

function hasVersion(task: Task) {
  return typeof task.updatedAt === "string" && Number.isFinite(Date.parse(task.updatedAt));
}

function isTask(value: unknown): value is Task {
  if (!value || typeof value !== "object") return false;
  const task = value as Partial<Task>;
  return (
    typeof task.id === "string" &&
    task.id.length > 0 &&
    typeof task.title === "string" &&
    task.title.trim().length > 0 &&
    typeof task.description === "string" &&
    task.status !== undefined &&
    TASK_STATUSES.includes(task.status) &&
    task.priority !== undefined &&
    TASK_PRIORITIES.includes(task.priority) &&
    Array.isArray(task.tags) &&
    task.tags.every((tag) => typeof tag === "string") &&
    typeof task.createdAt === "string" &&
    Number.isFinite(Date.parse(task.createdAt)) &&
    (task.deletedAt === undefined ||
      (typeof task.deletedAt === "string" && Number.isFinite(Date.parse(task.deletedAt))))
  );
}

function isSuccessfulStatus(
  status: DesktopSyncResult["status"] | undefined,
): status is "applied" | "stale" | "deleted" {
  return status === "applied" || status === "stale" || status === "deleted";
}
