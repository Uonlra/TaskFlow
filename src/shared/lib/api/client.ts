import { resolveApiUrl } from "@/shared/lib/api/runtime";

type JsonRequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  cache?: RequestCache;
};

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly taskId?: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

export async function requestJson<T = unknown>(input: RequestInfo | URL, options: JsonRequestOptions = {}): Promise<T> {
  const response = await apiFetch(input, {
    method: options.method ?? "GET",
    headers: options.body === undefined ? options.headers : { "Content-Type": "application/json", ...options.headers },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.cache ? { cache: options.cache } : {}),
  });
  return readJsonResponse<T>(response);
}

export function apiFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  return fetch(resolveApiUrl(input), {
    ...init,
    credentials: init.credentials ?? "include",
  });
}

export async function readJsonResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiRequestError(
      typeof payload?.message === "string" && payload.message ? payload.message : "请求失败，请稍后再试。",
      response.status,
      response.status === 409 && typeof payload?.taskId === "string" ? payload.taskId : undefined,
      typeof payload?.code === "string" ? payload.code : undefined,
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
