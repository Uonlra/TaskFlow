import { z } from "zod";
import { assistantErrorPayload, deepSeekErrorCode } from "@/features/assistant-chat/assistant-errors";
import { checkDeepSeekKey } from "@/features/assistant-chat/deepseek";
import { hasDeepSeekKey, removeDeepSeekKey, saveDeepSeekKey } from "@/features/assistant-chat/deepseek-key-repository";
import { reportDeepSeekStorageError } from "@/features/assistant-chat/deepseek-storage-error";
import { readAssistantBody } from "@/features/assistant-chat/request-body";
import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";

const inputSchema = z.strictObject({
  apiKey: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .regex(/^[\x21-\x7e]+$/),
});

function response(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function withAccount(
  request: Request,
  stage: "status" | "write" | "delete",
  operation: (accountId: string) => Promise<Response>,
) {
  const auth = await getCurrentAuthEnvelope();
  if (!auth?.user) return response(assistantErrorPayload("login_required"), 401);
  if (request.headers.get("X-TaskFlow-Account-Id") !== auth.user.id) {
    return response(assistantErrorPayload("account_changed"), 403);
  }
  try {
    return await operation(auth.user.id);
  } catch (error) {
    return response(assistantErrorPayload(reportDeepSeekStorageError(error, stage)), 503);
  }
}

export function GET(request: Request) {
  return withAccount(request, "status", async (id) => response({ configured: await hasDeepSeekKey(id) }));
}

export function PUT(request: Request) {
  return withAccount(request, "write", async (id) => {
    const body = await readAssistantBody(request, 2048);
    if (!body.ok) return response(assistantErrorPayload("key_input_invalid"), body.status);
    const input = inputSchema.safeParse(body.value);
    if (!input.success) return response(assistantErrorPayload("key_input_invalid"), 400);
    const status = await checkDeepSeekKey(input.data.apiKey, request.signal);
    if (status !== 200) {
      const publicStatus = status === 401 || status === 403 ? 422 : status === 402 || status === 429 ? status : 503;
      return response(assistantErrorPayload(deepSeekErrorCode(status)), publicStatus);
    }
    if (request.signal.aborted) return response({ message: "保存请求已取消。" }, 408);
    await saveDeepSeekKey(id, input.data.apiKey);
    return response({ configured: true });
  });
}

export function DELETE(request: Request) {
  return withAccount(request, "delete", async (id) => {
    await removeDeepSeekKey(id);
    return response({ configured: false });
  });
}
