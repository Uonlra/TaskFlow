import { z } from "zod";
import { assistantAccountHeader } from "@/features/assistant/draft-contract";
import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { getLocalDate, resolveTaskDraft } from "@/features/assistant/draft-resolution";
import {
  AssistantServiceError,
  extractTask,
  getModelConfig,
  isAssistantAllowed,
} from "@/features/assistant/server/model-service";

const inputSchema = z
  .object({ text: z.string().trim().min(1).max(1000), timeZone: z.string().trim().min(1).max(100) })
  .strict();
// A small burst limit for pilot accounts on this server instance. Provider billing limits apply across instances.
const callsByAccount = new Map<string, { started: number; count: number }>();
function reserveCall(account: string) {
  const now = Date.now();
  const window = callsByAccount.get(account);
  if (!window || now - window.started >= 60_000) {
    callsByAccount.set(account, { started: now, count: 1 });
    return true;
  }
  if (window.count >= 5) return false;
  window.count++;
  return true;
}

function failure(status: number, code: string, message: string) {
  return Response.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const auth = await getCurrentAuthEnvelope();
  if (!auth?.user) return failure(401, "unauthenticated", "请登录后再生成任务草稿。");
  const expectedAccount = request.headers.get(assistantAccountHeader);
  if (expectedAccount !== null && expectedAccount !== auth.user.id) {
    return failure(403, "workspace_changed", "当前工作区与登录账号不一致，可手动填写。");
  }
  if (!isAssistantAllowed(auth.user.id)) return failure(403, "not_enabled", "当前账号尚未开放 AI 助手。");
  const config = getModelConfig();
  if (!config) return failure(503, "model_unconfigured", "模型服务尚未配置，可手动填写。");
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return failure(400, "invalid_input", "请提交 JSON 格式的任务指令。");
  }
  if (Number(request.headers.get("content-length")) > 16_384) return failure(413, "input_too_large", "任务指令过长。");
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure(400, "invalid_input", "请输入 1 至 1000 个字符的任务指令和有效时区。");
  const { text, timeZone } = parsed.data;
  let localDate: string;
  try {
    localDate = getLocalDate(timeZone);
  } catch {
    return failure(400, "invalid_timezone", "无法识别当前时区。");
  }
  if (!reserveCall(auth.user.id)) return failure(429, "rate_limited", "生成请求过于频繁，请稍后再试。");
  try {
    const extraction = await extractTask(config, text, localDate, timeZone, request.signal);
    return Response.json(resolveTaskDraft(text, extraction, localDate), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AssistantServiceError) return failure(error.status, error.code, error.message);
    return failure(502, "invalid_model_output", "模型未返回有效草稿，可重试或手动填写。");
  }
}
