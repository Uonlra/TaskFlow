import "server-only";

export const deepSeekBaseUrl = "https://api.deepseek.com";
export const deepSeekModel = "deepseek-flash";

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
