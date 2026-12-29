import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readDeepSeekKey } from "@/features/assistant-chat/deepseek-key-repository";
import { DELETE, GET, PUT } from "./route";

const auth = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/appwrite/server", () => ({ getCurrentAuthEnvelope: auth }));
vi.mock("@/shared/lib/appwrite/env", () => ({
  appwriteEndpoint: "http://fixture.invalid/v1",
  appwriteProjectId: "fixture",
  appwriteApiKey: "fixture-admin",
  appwriteDatabaseId: "db",
  appwriteTasksTableId: "tasks",
  appwriteAssistantSessionsTableId: "sessions",
  hasAppwriteAuthEnv: true,
}));
vi.hoisted(() => {
  process.env.APPWRITE_DEEPSEEK_KEYS_TABLE_ID = "private-keys";
  process.env.ASSISTANT_KEY_ENCRYPTION_KEY = "a1".repeat(32);
});

const rows = new Map<string, { encryptedKey: string }>();
const calls = vi.fn<typeof fetch>();
const firstKey = "synthetic-first";
const secondKey = "synthetic-second";

function request(method: string, accountId: string, apiKey?: string) {
  return new Request("http://localhost/api/assistant-chat/deepseek-key", {
    method,
    headers: { "X-TaskFlow-Account-Id": accountId },
    body: apiKey === undefined ? undefined : JSON.stringify({ apiKey }),
  });
}

describe("personal DeepSeek API key settings", () => {
  beforeEach(() => {
    rows.clear();
    auth.mockResolvedValue({ user: { id: "a" } });
    calls.mockReset();
    calls.mockImplementation(async (input, options) => {
      const url = new URL(String(input));
      const headers = new Headers(options?.headers);
      if (url.hostname === "api.deepseek.com") {
        expect(url.pathname).toBe("/user/balance");
        switch (headers.get("authorization")) {
          case `Bearer ${firstKey}`:
          case `Bearer ${secondKey}`:
            return Response.json({ is_available: true });
          case "Bearer insufficient":
            return Response.json({ is_available: false });
          default:
            return Response.json({ error: "fixture upstream error" }, { status: 401 });
        }
      }
      expect(url.pathname).toMatch(/^\/v1\/tablesdb\/db\/tables\/private-keys\/rows\/[a-f0-9]{32}$/);
      expect(headers.get("x-appwrite-key")).toBe("fixture-admin");
      const path = url.pathname;
      if (options?.method === "PUT") {
        const { data, permissions } = JSON.parse(String(options.body));
        expect(permissions).toEqual([]);
        rows.set(path, data);
        return Response.json(data);
      }
      if (options?.method === "DELETE" && rows.delete(path)) return new Response(null, { status: 204 });
      if (options?.method === "GET" && rows.has(path)) return Response.json(rows.get(path));
      return Response.json({ type: "row_not_found" }, { status: 404 });
    });
    vi.stubGlobal("fetch", calls);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("checks status without fetching the encrypted value", async () => {
    await PUT(request("PUT", "a", firstKey));
    expect(await (await GET(request("GET", "a"))).json()).toEqual({ configured: true });
    const url = new URL(String(calls.mock.calls.at(-1)?.[0]));
    expect(url.searchParams.getAll("queries[]")).toEqual([JSON.stringify({ method: "select", values: ["$id"] })]);
  });

  it("stores only ciphertext, refuses account switching, and supports replacing and removing keys", async () => {
    const saved = await PUT(request("PUT", "a", firstKey));
    expect(await saved.json()).toEqual({ configured: true });
    expect(saved.headers.get("cache-control")).toBe("private, no-store");
    const original = [...rows.values()][0]!.encryptedKey;
    expect(original).not.toContain(firstKey);
    expect(await readDeepSeekKey("a")).toBe(firstKey);
    expect(await readDeepSeekKey("b")).toBeNull();

    auth.mockResolvedValue({ user: { id: "b" } });
    expect((await GET(request("GET", "a"))).status).toBe(403);
    expect((await PUT(request("PUT", "a", secondKey))).status).toBe(403);
    expect((await DELETE(request("DELETE", "a"))).status).toBe(403);
    expect(await (await GET(request("GET", "b"))).json()).toEqual({ configured: false });
    expect((await PUT(request("PUT", "b", secondKey))).status).toBe(200);
    expect(await readDeepSeekKey("b")).toBe(secondKey);
    expect(await readDeepSeekKey("a")).toBe(firstKey);

    const secondPath = [...rows.keys()][1]!;
    rows.set(secondPath, { encryptedKey: original });
    await expect(readDeepSeekKey("b")).rejects.toThrow();
    expect((await DELETE(request("DELETE", "b"))).status).toBe(200);
    expect((await DELETE(request("DELETE", "b"))).status).toBe(200);
    expect(await readDeepSeekKey("b")).toBeNull();

    auth.mockResolvedValue({ user: { id: "a" } });
    expect((await PUT(request("PUT", "a", secondKey))).status).toBe(200);
    expect(await readDeepSeekKey("a")).toBe(secondKey);
  });

  it("preserves an existing key on failed verification and requires authentication", async () => {
    await PUT(request("PUT", "a", firstKey));
    const invalid = await PUT(request("PUT", "a", "invalid"));
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toMatchObject({ code: "key_invalid" });
    const insufficient = await PUT(request("PUT", "a", "insufficient"));
    expect(insufficient.status).toBe(402);
    expect(await insufficient.json()).toMatchObject({ code: "balance_insufficient" });
    expect(await readDeepSeekKey("a")).toBe(firstKey);
    auth.mockResolvedValue(null);
    expect((await GET(request("GET", "a"))).status).toBe(401);
    expect((await PUT(request("PUT", "a", secondKey))).status).toBe(401);
    expect((await DELETE(request("DELETE", "a"))).status).toBe(401);
  });

  it("distinguishes missing storage, insufficient permissions and an unavailable service without logging upstream details", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      for (const [status, type, code] of [
        [404, "table_not_found", "key_storage_not_configured"],
        [403, "general_unauthorized_scope", "key_storage_permission"],
        [403, "project_paused", "key_storage_unavailable"],
      ] as const) {
        calls.mockResolvedValueOnce(Response.json({ type, message: "secret fixture value" }, { status }));
        const response = await GET(request("GET", "a"));
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ code });
        expect(warn).toHaveBeenLastCalledWith("[assistant-key-storage]", { operation: "status", code, status });
      }
    } finally {
      warn.mockRestore();
    }
  });
});
