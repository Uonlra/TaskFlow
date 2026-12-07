import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { assistantAccountHeader } from "@/features/assistant/draft-contract";
import { GET } from "./route";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ auth: vi.fn(), secret: vi.fn() }));
vi.mock("@/shared/lib/appwrite/server", async () => ({
  getCurrentAuthEnvelope: mocks.auth,
  AppwriteRequestError: (await import("@/shared/lib/appwrite/request")).AppwriteRequestError,
}));
vi.mock("@/shared/lib/appwrite/session", () => ({ getAppwriteSessionSecret: mocks.secret }));
vi.mock("@/shared/lib/appwrite/env", () => ({
  appwriteDatabaseId: "test-db",
  appwriteTasksTableId: "tasks",
  hasAppwriteDatabaseEnv: true,
  appwriteEndpoint: "https://appwrite.example.test/v1",
  appwriteProjectId: "test-project",
  appwriteApiKey: "unused-test-key",
}));

const fetchMock = vi.fn<typeof fetch>();
function search(query = "周会", page = "1", accountId: string | null = "account-a") {
  const params = new URLSearchParams({ query, page });
  return GET(
    new NextRequest(`http://localhost/api/assistant/task-search?${params}`, {
      headers: accountId === null ? {} : { [assistantAccountHeader]: accountId },
    }),
  );
}

beforeEach(() => {
  mocks.auth.mockResolvedValue({ user: { id: "account-a" } });
  mocks.secret.mockResolvedValue("account-a-secret");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("AI_ASSISTANT_ENABLED", "1");
  vi.stubEnv("AI_ASSISTANT_ALLOWED_USER_IDS", "account-a");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("登录失效、旧工作区和未开放试用的账号在读取任务前被拦截", async () => {
  expect((await search("周会", "1", "account-b")).status).toBe(403);
  expect((await search("周会", "1", null)).status).toBe(403);
  vi.stubEnv("AI_ASSISTANT_ALLOWED_USER_IDS", "");
  expect((await search()).status).toBe(403);
  mocks.secret.mockResolvedValue(null);
  expect((await search()).status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("拒绝空关键词、超长关键词和无效页码", async () => {
  for (const [query, page] of [
    ["  ", "1"],
    ["词".repeat(201), "1"],
    ["周会", "0"],
    ["周会", "1.5"],
  ]) {
    expect((await search(query, page)).status).toBe(400);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

it("跨过 Appwrite 游标页匹配短词，包括旧任务的标题、描述和标签，仅返回当前页摘要", async () => {
  const rows = Array.from({ length: 112 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString();
    return {
      $id: String(index).padStart(3, "0"),
      $createdAt: date,
      $updatedAt: date,
      title: index === 111 ? "" : index > 101 ? "周会纪要" : "其他事项",
      taskName: index === 111 ? "旧周会" : null,
      description: index === 100 ? "准备周会" : "",
      tags: index === 101 ? ["周会"] : [],
      priority: "low",
      status: index === 100 ? "done" : "todo",
    };
  });
  fetchMock.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const queries = url.searchParams.getAll("queries[]").map((query) => JSON.parse(query));
    expect(url.pathname).toBe("/v1/tablesdb/test-db/tables/tasks/rows");
    const headers = new Headers(init?.headers);
    expect(headers.get("X-Appwrite-Session")).toBe("account-a-secret");
    expect(headers.has("X-Appwrite-Key")).toBe(false);
    expect(queries).toContainEqual({ method: "isNull", attribute: "deletedAt" });
    const cursor = queries.find((entry) => entry.method === "cursorAfter");
    if (cursor) expect(cursor.values).toEqual(["099"]);
    return Response.json({ rows: cursor ? rows.slice(100) : rows.slice(0, 100) });
  });

  const first = await search();
  expect(first.headers.get("Cache-Control")).toBe("private, no-store");
  const firstPage = await first.json();
  expect(firstPage).toMatchObject({ page: 1, total: 12, hasNext: true });
  expect(firstPage.tasks).toHaveLength(10);
  expect(firstPage.tasks[0]).toEqual({ id: "111", title: "旧周会", status: "todo", priority: "low" });
  const second = await search("周会", "2");
  expect(await second.json()).toEqual({
    page: 2,
    total: 12,
    hasNext: false,
    tasks: [
      { id: "101", title: "其他事项", status: "todo", priority: "low" },
      { id: "100", title: "其他事项", status: "done", priority: "low" },
    ],
  });
});
