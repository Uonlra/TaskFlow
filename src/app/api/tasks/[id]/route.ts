import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { taskUpdateSchema } from "@/features/tasks/schemas/task-schema";
import { taskStatusSchema as taskStatusValueSchema } from "@/features/tasks/types/task-values";
import type { Task } from "@/features/tasks/types/task.types";
import { handleApiError } from "@/shared/lib/api/error";
import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { getAppwriteSessionSecret } from "@/shared/lib/appwrite/session";
import { deleteTask, getTask, updateTask, updateTaskStatus } from "@/shared/lib/appwrite/tasks";

const taskStatusRequestSchema = z
  .object({
    status: taskStatusValueSchema,
  })
  .strict();

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const sessionSecret = await getAppwriteSessionSecret();
  const auth = await getCurrentAuthEnvelope();

  if (!sessionSecret || !auth?.user) {
    return NextResponse.json({ message: "请先登录后再查看任务详情。" }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const task = await getTask(sessionSecret, id, request);
    return NextResponse.json({ task });
  } catch (error) {
    return handleApiError(error, "无法加载任务详情，请稍后再试。");
  }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const sessionSecret = await getAppwriteSessionSecret();
  const auth = await getCurrentAuthEnvelope();

  if (!sessionSecret || !auth?.user) {
    return NextResponse.json({ message: "请先登录后再修改任务。" }, { status: 401 });
  }

  try {
    const { id } = await context.params;

    // Ordinary web edits cannot accidentally restore a tombstone by its old URL.
    await getTask(sessionSecret, id, request);

    const payload = await request.json().catch(() => null);
    const parsedStatus = taskStatusRequestSchema.safeParse(payload);

    if (parsedStatus.success) {
      const task = await updateTaskStatus(sessionSecret, id, parsedStatus.data.status as Task["status"], request);

      return NextResponse.json({ task });
    }

    const parsedTask = taskUpdateSchema.safeParse(payload);

    if (!parsedTask.success) {
      return NextResponse.json(
        { message: parsedTask.error.issues[0]?.message ?? "任务信息格式不正确。" },
        { status: 400 },
      );
    }

    const task = await updateTask(sessionSecret, id, parsedTask.data, request);
    return NextResponse.json({ task });
  } catch (error) {
    return handleApiError(error, "更新任务失败，请稍后再试。");
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const sessionSecret = await getAppwriteSessionSecret();
  const auth = await getCurrentAuthEnvelope();

  if (!sessionSecret || !auth?.user) {
    return NextResponse.json({ message: "请先登录后再删除任务。" }, { status: 401 });
  }

  try {
    const { id } = await context.params;

    await deleteTask(sessionSecret, id, request);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error, "删除任务失败，请稍后再试。");
  }
}
