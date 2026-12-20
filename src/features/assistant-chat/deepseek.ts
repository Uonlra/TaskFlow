import "server-only";

export const deepSeekBaseUrl = "https://api.deepseek.com";
export const deepSeekModel = "deepseek-flash";

export function deepSeekErrorMessage(status?: number) {
  if (status === 401 || status === 403) return "DeepSeek API Key 无效或已撤销。请在设置中更新。";
  if (status === 402) return "DeepSeek 账户余额不足。请充值后重试。";
  if (status === 429) return "DeepSeek 请求过于频繁，请稍后重试。";
  return "DeepSeek 暂时无法响应，请稍后重试。";
}

export async function checkDeepSeekKey(apiKey: string, signal: AbortSignal) {
  try {
    const response = await fetch(`${deepSeekBaseUrl}/user/balance`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    if (!response.ok) return response.status;
    const balance: unknown = await response.json();
    if (!balance || typeof balance !== "object" || !("is_available" in balance)) return 503;
    if (balance.is_available === true) return 200;
    return balance.is_available === false ? 402 : 503;
  } catch {
    return 503;
  }
}
