import { NextResponse, type NextRequest } from "next/server";
import { mergeTaskSnapshots, sameTaskContent, TASK_EDIT_FIELDS } from "@/features/tasks/sync/task-sync-merge";
import { orderTaskTransfers } from "@/features/tasks/utils/task-transfer-order";
import { plannedDateSchema } from "@/features/tasks/schemas/task-schema";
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
  listSyncTasksPage,
} from "@/shared/lib/appwrite/tasks";
import { handleApiError } from "@/shared/lib/api/error";

export async function GET(request: NextRequest) {
  const secret = await getAppwriteSessionSecret();
  const auth = await getCurrentAuthEnvelope();
  if (!secret || !auth?.user) return NextResponse.json({ message: "请先登录后再同步任务。" }, { status: 401 });
  try {
    const cursor = request.nextUrl.searchParams.get("cursor") ?? undefined;
    if (request.nextUrl.searchParams.get("delta") !== "1")
      return NextResponse.json({ ...(await listSyncTasksPage(secret, request, cursor)), accountId: auth.user.id });
    const since = request.nextUrl.searchParams.get("since") ?? undefined;
    if (since !== undefined && !z.iso.datetime().safeParse(since).success)
      return NextResponse.json({ message: "无效的同步时间。" }, { status: 400 });
    const watermark = cursor ? undefined : await getSyncWatermark(secret, request);
    const page = await listSyncTasksPage(secret, request, cursor, true, since);
    return NextResponse.json({ ...page, watermark, accountId: auth.user.id });
  } catch (error) {
    return handleApiError(error, "无法拉取任务同步记录。");
  }
}

const syncDateSchema = z.string().refine((value) => Number.isFinite(Date.parse(value)), "时间格式不正确。");

const syncTaskPayloadSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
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
  deletedAt: syncDateSchema.optional(),
});

const syncOperationSchema = z.object({
  operationId: z.string().min(1),
  accountId: z.string().min(1),
  taskId: z.string().min(1),
  operation: z.enum(["upsert", "upsertWithPlan", "delete", "checkedUpsert", "checkedDelete"]),
  baseUpdatedAt: syncDateSchema.nullable().optional(),
  base: snapshotSchema.optional(),
  touchedFields: z.array(z.enum(TASK_EDIT_FIELDS)).max(TASK_EDIT_FIELDS.length).optional(),
  payload: z.unknown(),
  clientUpdatedAt: syncDateSchema,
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

  const results: SyncResult[] = [];

  let ordered: typeof parsed.data.operations;
  try {
    ordered = orderTaskTransfers(parsed.data.operations);
  } catch {
    return NextResponse.json({ message: "任务来源关系存在循环。" }, { status: 400 });
  }
  for (const operation of ordered) {
    try {
      results.push(await applySyncOperation(sessionSecret, auth.user.id, operation, request));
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
      results.push({
        operationId: operation.operationId,
        taskId: operation.taskId,
        status: "error",
        code,
        ...(remote ? { task: remote } : {}),
        message: error instanceof TaskEvolutionError ? error.message : "同步任务失败，将在下次联网时重试。",
      });
    }
  }

  return NextResponse.json({ results });
}

async function applySyncOperation(
  sessionSecret: string,
  userId: string,
  operation: SyncOperation,
  request: NextRequest,
): Promise<SyncResult> {
  const checked = operation.operation === "checkedUpsert" || operation.operation === "checkedDelete";
  if (checked && operation.baseUpdatedAt === undefined) throw new TaskEvolutionError("invalid", "缺少同步基准版本。");
  const remote = await findRemoteTask(sessionSecret, operation.taskId, request);
  if (checked) {
    // Only the server assigns the write time. The Appwrite row version is checked again inside the transaction.
    operation.clientUpdatedAt = new Date(
      Math.max(Date.now(), Date.parse(remote?.syncClientUpdatedAt ?? remote?.updatedAt ?? "") + 1 || 0),
    ).toISOString();
    const snapshot = snapshotSchema.safeParse(operation.payload);
    if (!snapshot.success) throw new TaskEvolutionError("invalid", "同步任务快照格式不正确。");
    const local = snapshot.data;
    if (local.id !== operation.taskId || Boolean(local.deletedAt) !== (operation.operation === "checkedDelete"))
      throw new TaskEvolutionError("invalid", "任务快照与操作不匹配。");
    if (!remote && operation.baseUpdatedAt !== null)
      throw new TaskEvolutionError("conflict", "云端原任务不存在，已保留本地修改。");
    if (remote) {
      const replay = { operationId: operation.operationId, taskId: operation.taskId, task: remote };
      if (sameTaskContent(local, remote)) return { ...replay, status: "stale" };
      // The source transaction creates an offline transfer's initial target before its own
      // queued edits arrive. Only use a baseline reconstructed from the committed source.
      let base = operation.base;
      if (
        operation.baseUpdatedAt === null &&
        local.evolution?.origin &&
        local.evolution.detachedTaskLinksThrough === undefined
      ) {
        base = await validateTaskOrigin(sessionSecret, local.evolution, request);
      }
      if (base ? !sameTaskContent(base, remote) : operation.baseUpdatedAt !== remote.updatedAt) {
        const merged = base && mergeTaskSnapshots(base, local, remote, operation.touchedFields);
        if (!merged) return { ...replay, status: "stale" };
        if (sameTaskContent(merged, remote)) return { ...replay, status: "applied" };
        operation.payload = merged;
      }
    }
  }
  const expectedVersion: [Task] | [] = checked && remote ? [remote] : [];
  if (operation.operation === "delete" || operation.operation === "checkedDelete") {
    const snapshot =
      operation.payload && typeof operation.payload === "object" && "title" in operation.payload
        ? parseTaskPayload(operation.payload, operation.taskId)
        : undefined;
    if (!remote) {
      // Retain deletion history even for a task created and deleted offline.
      const tombstone = await createTask(
        sessionSecret,
        userId,
        snapshot ?? { title: "已删除任务", description: "", status: "todo", priority: "medium", tags: "", dueDate: "" },
        request,
        operation.taskId,
        operation.clientUpdatedAt,
        operation.clientUpdatedAt,
      );
      return { operationId: operation.operationId, taskId: operation.taskId, status: "deleted", task: tombstone };
    }

    if (snapshot?.evolution) assertEvolutionExtension(remote.evolution, snapshot.evolution);
    if (
      snapshot?.evolution &&
      snapshot.evolution.revision > (remote.evolution?.revision ?? -1) &&
      isRemoteNewer(remote, operation.clientUpdatedAt)
    ) {
      throw new TaskEvolutionError("conflict", "云端任务已有修改，已保留本地删除和探索记录。");
    }
    if (isRemoteNewer(remote, operation.clientUpdatedAt)) {
      return { operationId: operation.operationId, taskId: operation.taskId, status: "stale", task: remote };
    }

    const tombstone = await deleteTask(
      sessionSecret,
      operation.taskId,
      request,
      operation.clientUpdatedAt,
      snapshot,
      userId,
      ...expectedVersion,
    );
    return { operationId: operation.operationId, taskId: operation.taskId, status: "deleted", task: tombstone };
  }

  const input = parseTaskPayload(operation.payload, operation.taskId);
  if (remote?.evolution) {
    // Only acknowledge a superseded snapshot when all its events are present remotely.
    if (input.evolution && remote.evolution.revision > input.evolution.revision) {
      assertEvolutionExtension(input.evolution, remote.evolution);
      return { operationId: operation.operationId, taskId: operation.taskId, status: "stale", task: remote };
    }
    assertEvolutionExtension(remote.evolution, input.evolution);
  }
  if (
    remote &&
    input.evolution &&
    input.evolution.revision > (remote.evolution?.revision ?? -1) &&
    isRemoteNewer(remote, operation.clientUpdatedAt)
  ) {
    throw new TaskEvolutionError("conflict", "云端任务已有修改，已保留本地探索记录，请处理同步冲突。");
  }

  if (remote && isRemoteNewer(remote, operation.clientUpdatedAt)) {
    return { operationId: operation.operationId, taskId: operation.taskId, status: "stale", task: remote };
  }

  if (remote) {
    const task = await updateTask(
      sessionSecret,
      operation.taskId,
      input,
      request,
      operation.clientUpdatedAt,
      userId,
      ...expectedVersion,
    );
    return { operationId: operation.operationId, taskId: operation.taskId, status: "applied", task };
  }

  try {
    const task = await createTask(sessionSecret, userId, input, request, operation.taskId, operation.clientUpdatedAt);
    return { operationId: operation.operationId, taskId: operation.taskId, status: "applied", task };
  } catch (error) {
    if (!isConflict(error)) throw error;

    const existing = await findRemoteTask(sessionSecret, operation.taskId, request);
    if (!existing) throw error;
    if (checked)
      return { operationId: operation.operationId, taskId: operation.taskId, status: "stale", task: existing };
    if (existing.evolution) {
      if (input.evolution && existing.evolution.revision > input.evolution.revision) {
        assertEvolutionExtension(input.evolution, existing.evolution);
        return { operationId: operation.operationId, taskId: operation.taskId, status: "stale", task: existing };
      }
      assertEvolutionExtension(existing.evolution, input.evolution);
    }
    if (
      input.evolution &&
      input.evolution.revision > (existing.evolution?.revision ?? -1) &&
      isRemoteNewer(existing, operation.clientUpdatedAt)
    ) {
      throw new TaskEvolutionError("conflict", "云端任务已有修改，已保留本地探索记录。");
    }
    if (isRemoteNewer(existing, operation.clientUpdatedAt)) {
      return { operationId: operation.operationId, taskId: operation.taskId, status: "stale", task: existing };
    }

    const task = await updateTask(sessionSecret, operation.taskId, input, request, operation.clientUpdatedAt, userId);
    return { operationId: operation.operationId, taskId: operation.taskId, status: "applied", task };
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

function isRemoteNewer(remote: Task, clientUpdatedAt: string) {
  if (!remote.updatedAt) return false;
  return Date.parse(remote.syncClientUpdatedAt ?? remote.updatedAt) >= Date.parse(clientUpdatedAt);
}

function isNotFound(error: unknown) {
  return error instanceof AppwriteRequestError && error.status === 404;
}

function isConflict(error: unknown) {
  return error instanceof AppwriteRequestError && error.status === 409;
}
