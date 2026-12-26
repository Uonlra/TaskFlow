import { NextResponse, type NextRequest } from "next/server";
import { parseTaskBackupRecord } from "@/features/tasks/utils/task-backup";
import { handleApiError } from "@/shared/lib/api/error";
import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { getAppwriteSessionSecret } from "@/shared/lib/appwrite/session";
import { restoreTaskBackup } from "@/shared/lib/appwrite/tasks";

export async function POST(request: NextRequest) {
  const session = await getAppwriteSessionSecret();
  const auth = await getCurrentAuthEnvelope();
  if (!session || !auth?.user) return NextResponse.json({ message: "请先登录后再还原备份。" }, { status: 401 });

  const payload = await request.json().catch(() => null);
  if (payload?.accountId !== auth.user.id)
    return NextResponse.json({ message: "当前登录账号已更换，请返回任务页核对。" }, { status: 403 });

  let backup;
  try {
    backup = parseTaskBackupRecord(payload.task);
  } catch (error) {
    return NextResponse.json({ message: (error as Error).message }, { status: 400 });
  }

  try {
    const result = await restoreTaskBackup(session, auth.user.id, backup, request);
    return NextResponse.json({ accountId: auth.user.id, taskId: backup.id, status: result.status });
  } catch (error) {
    return handleApiError(error, "无法还原备份，请稍后重试。");
  }
}
