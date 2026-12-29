export const assistantErrors = {
  login_required: "登录已失效，请重新登录后继续。",
  account_changed: "当前登录账号已更换，请重新打开助手。",
  key_missing: "请先保存个人 DeepSeek API Key。",
  key_input_invalid: "请输入有效的 DeepSeek API Key。",
  key_invalid: "DeepSeek API Key 无效或已撤销，请更新后再试。",
  key_unreadable: "已保存的 DeepSeek API Key 无法读取，请重新保存。",
  balance_insufficient: "DeepSeek 账户余额不足，充值后可手动重试。",
  rate_limited: "DeepSeek 请求过于频繁，请稍等片刻再重试。",
  provider_unavailable: "DeepSeek 暂时无法响应，请稍后重试。",
  key_storage_not_configured: "站点尚未配置密钥存储，请联系站点管理员。",
  key_storage_permission: "站点无法访问密钥表，请联系管理员检查 Appwrite 权限。",
  key_storage_unavailable: "密钥存储服务暂时不可用，请稍后重试。",
  connection_interrupted: "连接中断或请求超时，请检查网络后重试。",
  message_failed: "本次消息未发送成功，可以编辑或重试。",
  empty_reply: "DeepSeek 没有返回可显示的内容，请重试或换个问法。",
  invalid_request: "请检查消息内容，每条消息最多 8,000 个字符。",
  payload_too_large: "消息内容太长，请缩短后重新发送。",
  branch_missing: "所选分支已不可用，请重新选择分支后再试。",
  selection_changed: "有些待办已完成或无法访问，请重新选择待办后再发送。",
  task_unavailable: "当前任务已删除或不可访问，取消共享后仍可继续对话。",
  task_read_failed: "暂时无法读取任务，请重试或取消共享任务后再发送。",
  scope_required: "请先确认共享演进摘要，或取消追问。",
  invalid_dates: "开始日期不能晚于结束日期，请调整日期范围。",
} as const;

export type AssistantErrorCode = keyof typeof assistantErrors;

export const deepSeekPlatformHref = "https://platform.deepseek.com/";

export function readAssistantErrorCode(value: unknown): AssistantErrorCode | undefined {
  return typeof value === "string" && Object.hasOwn(assistantErrors, value) ? (value as AssistantErrorCode) : undefined;
}

export function assistantErrorPayload(code: AssistantErrorCode) {
  return { code, message: assistantErrors[code] };
}

export function parseAssistantRuntimeError(error: Error): AssistantErrorCode {
  try {
    return readAssistantErrorCode(JSON.parse(error.message)?.code) ?? "message_failed";
  } catch {
    return error instanceof TypeError || error.name === "TimeoutError" ? "connection_interrupted" : "message_failed";
  }
}

export function deepSeekErrorCode(status?: number): AssistantErrorCode {
  if (status === 401 || status === 403) return "key_invalid";
  if (status === 402) return "balance_insufficient";
  if (status === 429) return "rate_limited";
  return "provider_unavailable";
}
