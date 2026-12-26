import { NextResponse, type NextRequest } from "next/server";
import { mergeTaskSnapshots, sameTaskContent, TASK_EDIT_FIELDS } from "@/features/tasks/sync/task-sync-merge";
import { orderTaskTransfers } from "@/features/tasks/utils/task-transfer-order";
import { parseTaskBackupRecord } from "@/features/tasks/utils/task-backup";
import { plannedDateSchema, taskTitleSchema } from "@/features/tasks/schemas/task-schema";
import { z } from "zod";
import { parseTaskEvolution, assertEvolutionExtension } from "@/features/tasks/domain/task-evolution-storage";
import { TaskEvolutionError } from "@/features/tasks/domain/task-evolution";
import { taskEvolutionSnapshotSchema } from "@/features/tasks/schemas/task-evolution-snapshot-schema";

import { taskSchema, type TaskFormValues } from "@/features/tasks/schemas/task-schema";
import { taskPrioritySchema, taskStatusSchema } from "@/features/tasks/types/task-values";
import type { Task } from "@/features/tasks/types/task.types";
import { getCurrentAuthEnvelope, AppwriteRequestError } from "@/shared/lib/appwrite/server";
import { getAppwriteSessionSecret } from "@/shared/lib/appwrite/session";
import {
  createTask,
  deleteTask,
  getTask,
  updateTask,
  validateTaskOrigin,
  getSyncWatermark,
  readSyncTaskRow,
  readSyncTaskRows,
  restoreTaskBackup,
} from "@/shared/lib/appwrite/tasks";
import { makeSyncDownloadPage, retrySyncDownload, SYNC_RESPONSE_BYTES } from "@/shared/lib/appwrite/task-sync-download";
import { handleApiError } from "@/shared/lib/api/error";

export async function GET(request: NextRequest) {
  const secret = await getAppwriteSessionSecret();
  const auth = await getCurrentAuthEnvelope();
  if (!secret || !auth?.user) return NextResponse.json({ message: "请先登录后再同步任务。" }, { status: 401 });
  try {
    const params = request.nextUrl.searchParams;
    const cursor = params.get("cursor") ?? undefined;
    const recover = params.get("recover") === "1";
    const retryTask = params.get("retryTask");
    if (recover && retryTask) {
      const row = await readSyncTaskRow(secret, request, retryTask).catch((error) => {
        if (error instanceof AppwriteRequestError && error.status === 404) return undefined;
        throw error;
      });
      return NextResponse.json(retrySyncDownload(auth.user.id, retryTask, row));
    }
    const delta = params.get("delta") === "1";
    const since = delta ? (params.get("since") ?? undefined) : undefined;
    if (since !== undefined && !z.iso.datetime().safeParse(since).success)
      return NextResponse.json({ message: "无效的同步时间。" }, { status: 400 });
    const watermark = delta && !cursor ? await getSyncWatermark(secret, request) : undefined;
    const page = await readSyncTaskRows(secret, request, cursor, since);
    return NextResponse.json(makeSyncDownloadPage({ ...page, accountId: auth.user.id, watermark, recover }));
  } catch (error) {
    return handleApiError(error, "无法拉取任务同步记录。");
  }
}

const syncDateSchema = z.string().refine((value) => Number.isFinite(Date.parse(value)), "时间格式不正确。");

const syncTaskPayloadSchema = z.object({
  id: z.string().min(1),
  title: taskTitleSchema,
  description: z.string(),
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  tags: z.union([z.array(z.string()), z.string()]).optional(),
  dueDate: z.string().optional(),
  plannedDate: plannedDateSchema,
  evolution: taskEvolutionSnapshotSchema.optional(),
});

const snapshotSchema = syncTaskPayloadSchema.extend({
  tags: z.array(z.string()),
  createdAt: syncDateSchema,
  completedAt: syncDateSchema.optional(),
  deletedAt: syncDateSchema.optional(),
});

const checkedOperations = ["checkedUpsert", "checkedDelete", "checkedRestore", "checkedRestoreDelete"] as const;

const syncOperationSchema = z.object({
  operationId: z.string().min(1).max(256),
  accountId: z.string().min(1),
  taskId: z.string().min(1).max(256),
  operation: z.enum(["upsert", "upsertWithPlan", "delete", ...checkedOperations]),
  baseUpdatedAt: z.unknown().optional(),
  base: z.unknown().optional(),
  touchedFields: z.unknown().optional(),
  payload: z.unknown().optional(),
});

const checkedOperationSchema = z.object({
  baseUpdatedAt: syncDateSchema.nullable(),
  base: snapshotSchema.optional(),
  touchedFields: z.array(z.enum(TASK_EDIT_FIELDS)).max(TASK_EDIT_FIELDS.length).optional(),
  payload: snapshotSchema,
});

const syncRequestSchema = z.object({
  operations: z.array(syncOperationSchema).min(1).max(50),
});

type SyncOperation = z.infer<typeof syncOperationSchema>;
type SyncResult = {
  operationId: string;
  taskId: string;
  status: "applied" | "stale" | "deleted" | "error";
  task?: Task;
  taskDeferred?: true;
  message?: string;
  code?: "conflict" | "auth" | "permission" | "invalid" | "temporary";
};

export async function POST(request: NextRequest) {
  const sessionSecret = await getAppwriteSessionSecret();
  const auth = await getCurrentAuthEnvelope();

  if (!sessionSecret || !auth?.user) {
    return NextResponse.json({ message: "请先登录后再同步任务。" }, { status: 401 });
  }

  const payload = await request.json().catch(() => null);
  const parsed = syncRequestSchema.safeParse(payload);

  if (!parsed.success) {
    return NextResponse.json({ message: parsed.error.issues[0]?.message ?? "同步数据格式不正确。" }, { status: 400 });
  }

  if (parsed.data.operations.some((operation) => operation.accountId !== auth.user.id)) {
    return NextResponse.json({ message: "同步账户与当前登录账户不匹配。" }, { status: 403 });
  }
  if (parsed.data.operations.some(({ operation }) => !checkedOperations.some((checked) => checked === operation))) {
    return NextResponse.json(
      { code: "upgrade_required", message: "请更新桌面应用后再上传。待同步的修改仍保存在本机。" },
      { status: 409 },
    );
  }

  const results: SyncResult[] = [];
  // Keep room for the bounded metadata of all 50 results, even if their snapshots are deferred.
  let remainingBytes = SYNC_RESPONSE_BYTES - 512_000;

  let ordered: typeof parsed.data.operations;
  try {
    ordered = orderTaskTransfers(parsed.data.operations);
  } catch {
    return NextResponse.json({ message: "任务来源关系存在循环。" }, { status: 400 });
  }
  for (const operation of ordered) {
    let result: SyncResult;
    try {
      result = await applySyncOperation(sessionSecret, auth.user.id, operation, request);
    } catch (error) {
      const code =
        error instanceof TaskEvolutionError
          ? error.code === "conflict"
            ? "conflict"
            : "invalid"
          : error instanceof AppwriteRequestError && error.status === 401
            ? "auth"
            : error instanceof AppwriteRequestError && error.status === 403
              ? "permission"
              : "temporary";
      const remote =
        code === "conflict" ? await findRemoteTask(sessionSecret, operation.taskId, request).catch(() => null) : null;
      result = {
        operationId: operation.operationId,
        taskId: operation.taskId,
        status: "error",
        code,
        ...(remote ? { task: remote } : {}),
        message: error instanceof TaskEvolutionError ? error.message.slice(0, 512) : "同步任务失败，请手动重试。",
      };
    }
    if (result.task) {
      const size = Buffer.byteLength(JSON.stringify(result.task));
      if (size <= remainingBytes) remainingBytes -= size;
      else {
        delete result.task;
        result.taskDeferred = true;
      }
    }
    results.push(result);
  }

  return NextResponse.json({ results });
}

async function applySyncOperation(
  sessionSecret: string,
  userId: string,
  operation: SyncOperation,
  request: NextRequest,
): Promise<SyncResult> {
  const parsed = checkedOperationSchema.safeParse(operation);
  if (!parsed.success) throw new TaskEvolutionError("invalid", "同步任务快照或基准格式不正确。");
  const { operationId, taskId } = operation;
  const { payload: local, baseUpdatedAt, touchedFields } = parsed.data;
  const restoring = operation.operation === "checkedRestore" || operation.operation === "checkedRestoreDelete";
  const deleting = operation.operation === "checkedDelete" || operation.operation === "checkedRestoreDelete";
  if (
    local.id !== taskId ||
    (parsed.data.base && parsed.data.base.id !== taskId) ||
    Boolean(local.deletedAt) !== deleting
  )
    throw new TaskEvolutionError("invalid", "任务快照与操作不匹配。");

  if (restoring) {
    let backup;
    try {
      backup = parseTaskBackupRecord(local);
    } catch {
      throw new TaskEvolutionError("invalid", "还原的任务快照不符合备份格式。");
    }
    const result = await restoreTaskBackup(sessionSecret, userId, backup, request, deleting);
    if (result.status === "conflict")
      throw new TaskEvolutionError("conflict", "同 ID 的任务与备份不一致，已保留本地和云端记录。");
    return {
      operationId,
      taskId,
      status: result.status === "unchanged" ? "stale" : deleting ? "deleted" : "applied",
      task: result.task,
    };
  }

  const remote = await findRemoteTask(sessionSecret, taskId, request);
  if (!remote && baseUpdatedAt !== null) throw new TaskEvolutionError("conflict", "云端原任务不存在，已保留本地修改。");
  let snapshot: Task = local;
  if (remote) {
    if (sameTaskContent(local, remote)) return { operationId, taskId, status: "stale", task: remote };
    // A committed source can create the transfer target before its own upload.
    let base = parsed.data.base;
    if (baseUpdatedAt === null && local.evolution?.origin && local.evolution.detachedTaskLinksThrough === undefined)
      base = await validateTaskOrigin(sessionSecret, local.evolution, request);
    if (base ? !sameTaskContent(base, remote) : baseUpdatedAt !== remote.updatedAt) {
      const merged = base && mergeTaskSnapshots(base, local, remote, touchedFields);
      if (!merged) return { operationId, taskId, status: "stale", task: remote };
      if (sameTaskContent(merged, remote)) return { operationId, taskId, status: "applied", task: remote };
      snapshot = merged;
    }
  }

  // Use the current server version inside the write transaction. Client clocks cannot authorize a write.
  const timestamp = new Date(
    Math.max(Date.now(), Date.parse(remote?.syncClientUpdatedAt ?? remote?.updatedAt ?? "") + 1 || 0),
  ).toISOString();
  const input = parseTaskPayload(snapshot, taskId);
  const status = deleting ? "deleted" : "applied";
  if (remote) {
    if (input.evolution && remote.evolution && remote.evolution.revision > input.evolution.revision && !deleting) {
      assertEvolutionExtension(input.evolution, remote.evolution);
      return { operationId, taskId, status: "stale", task: remote };
    }
    const task = deleting
      ? await deleteTask(sessionSecret, taskId, request, timestamp, input, userId, remote)
      : await updateTask(sessionSecret, taskId, input, request, timestamp, userId, remote);
    return { operationId, taskId, status, task };
  }

  try {
    const task = await createTask(
      sessionSecret,
      userId,
      input,
      request,
      taskId,
      timestamp,
      deleting ? timestamp : undefined,
    );
    return { operationId, taskId, status, task };
  } catch (error) {
    if (!isConflict(error)) throw error;
    const existing = await findRemoteTask(sessionSecret, taskId, request);
    if (!existing) throw error;
    return { operationId, taskId, status: "stale", task: existing };
  }
}

function parseTaskPayload(payload: unknown, taskId: string): TaskFormValues {
  const parsed = syncTaskPayloadSchema.safeParse(payload);
  if (!parsed.success || parsed.data.id !== taskId) {
    throw new Error("同步任务内容不正确。");
  }

  const tags = Array.isArray(parsed.data.tags) ? parsed.data.tags.join(", ") : (parsed.data.tags ?? "");
  if (parsed.data.evolution) {
    const evolution = parseTaskEvolution(parsed.data.evolution, taskId);
    if (evolution.goal.objective !== parsed.data.title || evolution.status !== parsed.data.status)
      throw new TaskEvolutionError("invalid", "任务投影与历史不一致。");
  }
  return taskSchema.parse({ ...parsed.data, tags });
}

async function findRemoteTask(sessionSecret: string, taskId: string, request: NextRequest) {
  try {
    return await getTask(sessionSecret, taskId, request, true);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

function isNotFound(error: unknown) {
  return error instanceof AppwriteRequestError && error.status === 404;
}

function isConflict(error: unknown) {
  return error instanceof AppwriteRequestError && error.status === 409;
}
