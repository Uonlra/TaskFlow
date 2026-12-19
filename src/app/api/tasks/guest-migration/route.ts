import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { restoreTaskEvolution } from "@/features/tasks/domain/task-evolution-storage";
import { taskSchema } from "@/features/tasks/schemas/task-schema";
import { sameTaskContent } from "@/features/tasks/sync/task-sync-merge";
import { parseTagsInput } from "@/features/tasks/utils/task-tags";
import { handleApiError } from "@/shared/lib/api/error";
import { AppwriteRequestError, getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { getAppwriteSessionSecret } from "@/shared/lib/appwrite/session";
import { createTask, getTask } from "@/shared/lib/appwrite/tasks";

const migrationSchema = z.object({
  accountId: z.string().min(1),
  guestTaskId: z.string().min(1).max(128),
  task: taskSchema,
});

export async function POST(request: NextRequest) {
  const session = await getAppwriteSessionSecret();
  const auth = await getCurrentAuthEnvelope();
  if (!session || !auth?.user) return NextResponse.json({ message: "请登录后再迁移访客任务。" }, { status: 401 });

  const parsed = migrationSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "访客任务格式不正确。" }, { status: 400 });
  const { accountId, guestTaskId, task } = parsed.data;
  if (accountId !== auth.user.id)
    return NextResponse.json({ message: "当前登录账号已更换，访客任务仍保留在本标签页。" }, { status: 403 });

  // Appwrite's unique row ID arbitrates concurrent requests and retries after a lost response.
  const taskId = createHash("sha256")
    .update(JSON.stringify(["guest-task-migration", accountId, guestTaskId]))
    .digest("hex")
    .slice(0, 32);
  const receipt = { accountId, guestTaskId, taskId };
  try {
    try {
      await createTask(session, accountId, task, request, taskId);
      return NextResponse.json(receipt, { status: 201 });
    } catch (error) {
      if (!(error instanceof AppwriteRequestError && error.status === 409)) throw error;
    }
    const existing = await getTask(session, taskId, request).catch((error: unknown) => {
      if (error instanceof AppwriteRequestError && (error.status === 403 || error.status === 404)) return null;
      throw error;
    });
    if (!existing)
      return NextResponse.json({ message: "对应的云端任务已删除或不可读取，访客任务仍保留。" }, { status: 409 });

    // Replay confirms the same task. A later cloud edit never authorizes discarding
    // a different local version or replacing the edited cloud row.
    const expected = {
      ...existing,
      ...task,
      tags: parseTagsInput(task.tags),
      evolution: task.evolution ? restoreTaskEvolution(task.evolution, taskId) : undefined,
    };
    if (!sameTaskContent(existing, expected))
      return NextResponse.json(
        { message: "云端任务与本地记录不同。访客任务仍保留，请核对云端任务。", taskId },
        { status: 409 },
      );
    return NextResponse.json(receipt);
  } catch (error) {
    return handleApiError(error, "暂时无法确认迁移结果，访客任务仍保留，请重试。");
  }
}
