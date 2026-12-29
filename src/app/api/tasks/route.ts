import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { taskSchema } from "@/features/tasks/schemas/task-schema";
import { handleApiError } from "@/shared/lib/api/error";
import { AppwriteRequestError, getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { getAppwriteSessionSecret } from "@/shared/lib/appwrite/session";
import { createTask, getTask, listTasks, listTasksPage } from "@/shared/lib/appwrite/tasks";
import { parseTaskFiltersFromParams, parseTaskPageParam } from "@/features/tasks/utils/task-list-query";
import { parseTaskDateParam } from "@/features/tasks/utils/task-date-filters";

const confirmationKeySchema = z.uuid();
const confirmedDraftSchema = taskSchema
  .omit({ evolution: true })
  .extend({
    title: z.string().trim().min(1, "请填写任务标题。"),
    dueDate: z.union([z.iso.date(), z.literal("")]).optional(),
    tags: z.literal("").optional(),
    status: z.literal("todo"),
  })
  .strict();

async function createConfirmedDraft(
  sessionSecret: string,
  userId: string,
  key: string,
  input: z.infer<typeof confirmedDraftSchema>,
  request: NextRequest,
) {
  const taskId = createHash("sha256")
    .update(JSON.stringify(["task-create", userId, key.toLowerCase()]))
    .digest("hex")
    .slice(0, 32);
  try {
    const task = await createTask(sessionSecret, userId, input, request, taskId);
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) {
    if (!(error instanceof AppwriteRequestError && error.status === 409)) throw error;
  }

  // Appwrite enforces the row ID atomically. Read back through the same user's session.
  const existing = await getTask(sessionSecret, taskId, request).catch((error: unknown) => {
    if (error instanceof AppwriteRequestError && (error.status === 403 || error.status === 404)) return null;
    throw error;
  });
  if (!existing)
    return NextResponse.json({ message: "这次确认对应的任务已无法查看，请核对任务列表。" }, { status: 409 });
  if (
    existing.title !== input.title ||
    existing.description !== input.description ||
    existing.priority !== input.priority ||
    existing.status !== input.status ||
    existing.dueDate !== (input.dueDate || undefined) ||
    existing.tags.length > 0 ||
    (existing.plannedDate || undefined) !== (input.plannedDate || undefined) ||
    existing.evolution
  ) {
    return NextResponse.json({ message: "这次确认对应的任务内容已不同，请查看任务详情。", taskId }, { status: 409 });
  }
  return NextResponse.json({ task: existing });
}

export async function GET(request: NextRequest) {
  const sessionSecret = await getAppwriteSessionSecret();
  const auth = await getCurrentAuthEnvelope();

  if (!sessionSecret || !auth?.user) {
    return NextResponse.json({ message: "请先登录后再查看任务。" }, { status: 401 });
  }

  try {
    if (request.nextUrl.searchParams.has("page")) {
      const filters = parseTaskFiltersFromParams(request.nextUrl.searchParams);
      const page = parseTaskPageParam(request.nextUrl.searchParams.get("page"));
      const pageSize = Number(request.nextUrl.searchParams.get("limit")) || undefined;

      const asOf = request.nextUrl.searchParams.get("asOf");
      return NextResponse.json(
        await listTasksPage(
          sessionSecret,
          filters,
          page,
          pageSize,
          request,
          asOf && parseTaskDateParam(asOf) ? asOf : undefined,
        ),
      );
    }

    return NextResponse.json({ tasks: await listTasks(sessionSecret, request) });
  } catch (error) {
    return handleApiError(error, "无法加载任务列表，请稍后再试。");
  }
}

export async function POST(request: NextRequest) {
  const sessionSecret = await getAppwriteSessionSecret();
  const auth = await getCurrentAuthEnvelope();

  if (!sessionSecret || !auth?.user) {
    return NextResponse.json({ message: "请先登录后再创建任务。" }, { status: 401 });
  }

  const payload = await request.json().catch(() => null);
  try {
    const key = request.headers.get("Idempotency-Key");
    if (key !== null) {
      const expectedAccount = request.headers.get("X-TaskFlow-Account-Id");
      if (expectedAccount !== null && expectedAccount !== auth.user.id) {
        return NextResponse.json({ message: "当前登录账号已更换，请返回任务页核对。" }, { status: 403 });
      }
      if (!confirmationKeySchema.safeParse(key).success) {
        return NextResponse.json({ message: "任务确认标识格式不正确。" }, { status: 400 });
      }
      const draft = confirmedDraftSchema.safeParse(payload);
      if (!draft.success) return NextResponse.json({ message: "任务草稿内容格式不正确。" }, { status: 400 });
      return await createConfirmedDraft(sessionSecret, auth.user.id, key, draft.data, request);
    }

    const parsed = taskSchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json({ message: parsed.error.issues[0]?.message ?? "任务信息格式不正确。" }, { status: 400 });
    }
    const task = await createTask(sessionSecret, auth.user.id, parsed.data, request);
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) {
    return handleApiError(error, "创建任务失败，请稍后再试。");
  }
}
