import "server-only";

type ParsedBody = { ok: true; value: unknown } | { ok: false; status: 400 | 413 };

// Content-Length is optional for streamed requests. Enforce the same limit as bytes arrive.
export async function readAssistantBody(request: Request, maxBytes: number): Promise<ParsedBody> {
  if (Number(request.headers.get("content-length")) > maxBytes) return { ok: false, status: 413 };
  if (!request.body) return { ok: false, status: 400 };
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let json = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return { ok: false, status: 413 };
      }
      json += decoder.decode(value, { stream: true });
    }
    return { ok: true, value: JSON.parse(json + decoder.decode()) };
  } catch {
    return { ok: false, status: 400 };
  } finally {
    reader.releaseLock();
  }
}
