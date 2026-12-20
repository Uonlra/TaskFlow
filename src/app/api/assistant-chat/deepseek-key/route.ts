import { z } from "zod";
import { checkDeepSeekKey, deepSeekErrorMessage } from "@/features/assistant-chat/deepseek";
import { hasDeepSeekKey, removeDeepSeekKey, saveDeepSeekKey } from "@/features/assistant-chat/deepseek-key-repository";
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

async function withAccount(request: Request, operation: (accountId: string) => Promise<Response>) {
  const auth = await getCurrentAuthEnvelope();
  if (!auth?.user) return response({ message: "请登录后管理 DeepSeek API Key。" }, 401);
  if (request.headers.get("X-TaskFlow-Account-Id") !== auth.user.id) {
    return response({ message: "当前登录账号已更换，请刷新页面。" }, 403);
  }
  try {
    return await operation(auth.user.id);
  } catch {
    return response({ message: "DeepSeek 密钥设置暂时不可用，请稍后重试。" }, 503);
  }
}

export function GET(request: Request) {
  return withAccount(request, async (id) => response({ configured: await hasDeepSeekKey(id) }));
}

export function PUT(request: Request) {
  return withAccount(request, async (id) => {
    const input = inputSchema.safeParse(await request.json().catch(() => null));
    if (!input.success) return response({ message: "请输入有效的 DeepSeek API Key。" }, 400);
    const status = await checkDeepSeekKey(input.data.apiKey, request.signal);
    if (status !== 200) {
      const publicStatus = status === 401 || status === 403 ? 422 : status === 402 || status === 429 ? status : 503;
      return response({ message: deepSeekErrorMessage(status) }, publicStatus);
    }
    if (request.signal.aborted) return response({ message: "保存请求已取消。" }, 408);
    await saveDeepSeekKey(id, input.data.apiKey);
    return response({ configured: true });
  });
}

export function DELETE(request: Request) {
  return withAccount(request, async (id) => {
    await removeDeepSeekKey(id);
    return response({ configured: false });
  });
}
