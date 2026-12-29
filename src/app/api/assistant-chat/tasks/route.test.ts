import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppwriteRequestError } from "@/shared/lib/appwrite/request";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  secret: vi.fn(),
  getTask: vi.fn(),
  listPlanningTasks: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/appwrite/server", () => ({ getCurrentAuthEnvelope: mocks.auth }));
vi.mock("@/shared/lib/appwrite/session", () => ({ getAppwriteSessionSecret: mocks.secret }));
vi.mock("@/shared/lib/appwrite/tasks", () => ({ getTask: mocks.getTask, listPlanningTasks: mocks.listPlanningTasks }));

const task = {
  id: "review",
  title: "审阅计划",
  status: "todo",
  description: "private body",
  tags: ["private tag"],
  priority: "medium",
  dueDate: "2026-12-29",
  plannedDate: "2026-12-28",
  evolution: { branches: [{ id: "first", title: "方案一", goal: "private goal" }], history: ["private event"] },
};
function request(query: string, accountId = "account") {
  return GET(
    new Request("http://localhost/api/assistant-chat/tasks?" + query, {
      headers: { "X-TaskFlow-Account-Id": accountId },
    }),
  );
}
describe("assistant task picker", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: "account" } });
    mocks.secret.mockResolvedValue("session");
  });
  it("checks account and query before reading task information", async () => {
    expect((await request("id=review", "wrong")).status).toBe(403);
    for (const query of [
      "id=../test",
      "offset=-1",
      "offset=0.2",
      "search=" + "a".repeat(81),
      "backlog=today",
      "backlog=overdue&day=2026-02-30",
      "id=review&backlog=all",
      "backlog=unknown",
    ]) {
      expect((await request(query)).status).toBe(400);
    }
    mocks.secret.mockResolvedValue(null);
    expect((await request("id=review")).status).toBe(401);
    mocks.auth.mockResolvedValue(null);
    expect((await request("")).status).toBe(401);
    expect(mocks.listPlanningTasks).not.toHaveBeenCalled();
    expect(mocks.getTask).not.toHaveBeenCalled();
  });
  it("lists only the fields on a result row and preserves pagination", async () => {
    mocks.listPlanningTasks.mockResolvedValue({ tasks: [task], total: 15 });
    const response = await request("search=审阅&offset=12");
    expect(mocks.listPlanningTasks).toHaveBeenCalledWith(
      "session",
      {
        activeOnly: false,
        search: "审阅",
        offset: 12,
        limit: 12,
      },
      expect.any(Request),
    );
    expect(response.headers.get("cache-control")).toContain("private, no-store");
    expect(await response.json()).toEqual({
      tasks: [{ id: "review", title: "审阅计划", status: "todo", dueDate: "2026-12-29" }],
      hasMore: true,
    });
  });
  it.each([
    ["all", {}],
    ["high", { priority: "high" }],
    ["today", { plannedOrDueOn: "2026-12-28" }],
    ["overdue", { dueBefore: "2026-12-28" }],
  ])("lists active tasks in scope %s with planning fields and no descriptions", async (scope, filter) => {
    mocks.listPlanningTasks.mockResolvedValue({ tasks: [task], total: 1 });
    const response = await request(`backlog=${scope}&day=2026-12-28&search=审阅`);
    expect(response.status).toBe(200);
    expect(mocks.listPlanningTasks).toHaveBeenCalledWith(
      "session",
      {
        activeOnly: true,
        search: "审阅",
        offset: 0,
        limit: 12,
        ...filter,
      },
      expect.any(Request),
    );
    expect(await response.json()).toEqual({
      tasks: [
        {
          id: task.id,
          title: task.title,
          status: task.status,
          dueDate: task.dueDate,
          plannedDate: task.plannedDate,
          priority: task.priority,
        },
      ],
      hasMore: false,
      total: 1,
    });
  });
  it("returns branch choices without task descriptions or event history", async () => {
    mocks.getTask.mockResolvedValue(task);
    const response = await request("id=review");
    expect(mocks.getTask).toHaveBeenCalledWith("session", "review", expect.any(Request));
    expect(await response.json()).toEqual({
      task: { id: "review", title: "审阅计划", branches: [{ id: "first", title: "方案一" }] },
    });
  });
  it("does not disclose whether a private task exists", async () => {
    mocks.getTask.mockRejectedValue(new AppwriteRequestError(403, "private error"));
    const response = await request("id=review");
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("private");
  });
});
