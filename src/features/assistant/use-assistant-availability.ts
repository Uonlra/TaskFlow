"use client";

import { useKeyedQuery } from "@/shared/hooks/use-keyed-query";
import { requestJson } from "@/shared/lib/api/client";

async function loadAvailability(signal: AbortSignal) {
  const result = await requestJson<{ enabled: boolean }>("/api/assistant/availability", { cache: "no-store", signal });
  return result?.enabled === true;
}

const unavailableMessage = () => "暂时无法读取 AI 助手配置。";

export function useAssistantAvailability(webAccountId: string | undefined) {
  const key = process.env.NEXT_PUBLIC_TASK_ASSISTANT_PREVIEW === "1" ? (webAccountId ?? null) : null;
  const availability = useKeyedQuery({
    key,
    enabled: Boolean(key),
    load: loadAvailability,
    formatError: unavailableMessage,
  });
  return availability.data === true ? webAccountId : undefined;
}
