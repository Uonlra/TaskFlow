import { hasAppwriteAssistantSessions } from "@/shared/lib/appwrite/env";
import { AppwriteRequestError, getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { readCloudSession, writeCloudSession } from "@/features/assistant-chat/cloud-session-repository";
import { sessionWriteSchema } from "@/features/assistant-chat/session-snapshot";

function response(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function withAccount(request: Request, operation: (accountId: string) => Promise<Response>) {
  const auth = await getCurrentAuthEnvelope();
  if (!auth?.user) return response({ message: "请重新登录后同步会话。" }, 401);
  if (request.headers.get("X-TaskFlow-Account-Id") !== auth.user.id) {
    return response({ message: "当前登录账号已更换。" }, 403);
  }
  if (!hasAppwriteAssistantSessions) return response({ message: "会话同步尚未配置。" }, 503);
  try {
    return await operation(auth.user.id);
  } catch (error) {
    if (error instanceof AppwriteRequestError && error.status === 409) {
      return response({ message: "另一台设备已更新此会话。" }, 409);
    }
    return response({ message: "会话同步暂时不可用。" }, 503);
  }
}

export function GET(request: Request) {
  return withAccount(request, async (accountId) => response({ session: await readCloudSession(accountId) }));
}

export function PUT(request: Request) {
  return withAccount(request, async (accountId) => {
    const data = sessionWriteSchema.safeParse(await request.json().catch(() => null));
    if (!data.success) return response({ message: "会话格式无效。" }, 400);
    if (Buffer.byteLength(JSON.stringify(data.data.snapshot)) > 1_048_576) {
      return response({ message: "当前会话太长，无法同步。" }, 413);
    }
    return response({ revision: await writeCloudSession(accountId, data.data) });
  });
}
