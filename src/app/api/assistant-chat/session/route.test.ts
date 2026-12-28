import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

const auth = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/appwrite/server", async () => ({
  getCurrentAuthEnvelope: auth,
  AppwriteRequestError: (await import("@/shared/lib/appwrite/request")).AppwriteRequestError,
}));
vi.mock("@/shared/lib/appwrite/env", () => ({
  appwriteEndpoint: "https://fixture.invalid/v1",
  appwriteProjectId: "fixture",
  appwriteApiKey: "fixture-admin",
  appwriteDatabaseId: "db",
  appwriteAssistantSessionsTableId: "sessions",
  hasAppwriteAssistantSessions: true,
}));

const revision = "52c5f20d-197f-4b03-87ab-308e393d6b12";
const calls = vi.fn<typeof fetch>();
function read(version = revision, account = "a") {
  const url = new URL("https://fixture.invalid/api/assistant-chat/session");
  url.searchParams.set("revision", version);
  return GET(new Request(url, { headers: { "X-TaskFlow-Account-Id": account } }));
}

describe("conditional session reads", () => {
  beforeEach(() => {
    auth.mockResolvedValue({ user: { id: "a" } });
    vi.stubGlobal("fetch", calls);
  });
  afterEach(() => {
    vi.resetAllMocks();
    vi.unstubAllGlobals();
  });

  it("checks account and version before reading private session data", async () => {
    expect((await read("invalid")).status).toBe(400);
    expect((await read(revision, "b")).status).toBe(403);
    auth.mockResolvedValue(null);
    expect((await read()).status).toBe(401);
    expect(calls).not.toHaveBeenCalled();
  });

  it("selects only the revision when unchanged and forbids caching", async () => {
    calls.mockResolvedValueOnce(Response.json({ revision }));
    const response = await read();
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ unchanged: true });
    expect(calls).toHaveBeenCalledOnce();
    const url = new URL(String(calls.mock.calls[0][0]));
    expect(url.pathname).toMatch(/^\/v1\/tablesdb\/db\/tables\/sessions\/rows\/[a-f0-9]{32}$/);
    expect(url.searchParams.getAll("queries[]")).toEqual([JSON.stringify({ method: "select", values: ["revision"] })]);
  });

  it("fetches the full session only after a change and handles deletion", async () => {
    const snapshot = { messages: [], drafts: {}, title: "已更新" };
    calls
      .mockResolvedValueOnce(Response.json({ revision }))
      .mockResolvedValueOnce(Response.json({ revision, payload: JSON.stringify(snapshot) }))
      .mockResolvedValueOnce(Response.json({ type: "row_not_found" }, { status: 404 }));
    expect(await (await read(crypto.randomUUID())).json()).toEqual({ session: { revision, snapshot } });
    expect(await (await read()).json()).toEqual({ session: null });
    expect(calls).toHaveBeenCalledTimes(3);
  });
});
