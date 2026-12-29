import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/tasks/route";
import type { Task } from "@/features/tasks/types/task.types";
import { AppwriteRequestError } from "@/shared/lib/appwrite/server";

const mocks = vi.hoisted(() => ({
  getAppwriteSessionSecret: vi.fn(),
  getCurrentAuthEnvelope: vi.fn(),
  listTasks: vi.fn(),
  listTasksPage: vi.fn(),
  createTask: vi.fn(),
  getTask: vi.fn(),
}));

vi.mock("@/shared/lib/appwrite/session", () => ({
  getAppwriteSessionSecret: mocks.getAppwriteSessionSecret,
}));

vi.mock("@/shared/lib/appwrite/server", () => ({
  AppwriteRequestError: class AppwriteRequestError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
  getCurrentAuthEnvelope: mocks.getCurrentAuthEnvelope,
}));

vi.mock("@/shared/lib/appwrite/tasks", () => ({
  listTasks: mocks.listTasks,
  listTasksPage: mocks.listTasksPage,
  createTask: mocks.createTask,
  getTask: mocks.getTask,
}));

const authEnvelope = {
  user: {
    id: "user-1",
    email: "demo@example.com",
    name: "测试用户",
    emailVerified: true,
  },
};

describe("/api/tasks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("GET 未登录时返回 401", async () => {
    mocks.getAppwriteSessionSecret.mockResolvedValue(null);
    mocks.getCurrentAuthEnvelope.mockResolvedValue(null);
    const request = new NextRequest("http://localhost/api/tasks");

    const response = await GET(request);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      message: "请先登录后再查看任务。",
    });
    expect(mocks.listTasks).not.toHaveBeenCalled();
  });

  it("POST 任务格式无效时返回 400", async () => {
    mocks.getAppwriteSessionSecret.mockResolvedValue("session-secret");
    mocks.getCurrentAuthEnvelope.mockResolvedValue(authEnvelope);
    const request = new NextRequest("http://localhost/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "" }),
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect((await response.json()).message).toBeTruthy();
    expect(mocks.createTask).not.toHaveBeenCalled();
  });

  it("POST 登录用户提交有效任务时返回 201", async () => {
    mocks.getAppwriteSessionSecret.mockResolvedValue("session-secret");
    mocks.getCurrentAuthEnvelope.mockResolvedValue(authEnvelope);
    const input = {
      title: "API 测试任务",
      description: "验证任务 Route Handler",
      status: "todo",
      priority: "high",
      tags: "测试",
      dueDate: "",
    };
    const createdTask = {
      id: "task-1",
      ...input,
      tags: ["测试"],
      createdAt: "2026-08-14T10:00:00.000Z",
    };
    mocks.createTask.mockResolvedValue(createdTask);
    const request = new NextRequest("http://localhost/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });

    const response = await POST(request);

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ task: createdTask });
    expect(mocks.createTask).toHaveBeenCalledWith("session-secret", "user-1", input, request);
  });

  it("GET 带页码时使用 Appwrite 分页结果", async () => {
    mocks.getAppwriteSessionSecret.mockResolvedValue("session-secret");
    mocks.getCurrentAuthEnvelope.mockResolvedValue(authEnvelope);
    mocks.listTasksPage.mockResolvedValue({
      tasks: [{ id: "todo-1" }],
      total: 1,
      page: 1,
      pageSize: 1,
      hasNext: false,
      categoryCounts: { all: 2, active: 1, done: 1, near: 0 },
    });

    const request = new NextRequest("http://localhost/api/tasks?status=active&page=1&limit=1");
    const response = await GET(request);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      tasks: [{ id: "todo-1" }],
      total: 1,
      page: 1,
      pageSize: 1,
      hasNext: false,
      categoryCounts: { all: 2, active: 1, done: 1 },
    });
    expect(mocks.listTasksPage).toHaveBeenCalledWith(
      "session-secret",
      expect.objectContaining({ status: "active" }),
      1,
      1,
      request,
      undefined,
    );
    expect(mocks.listTasks).not.toHaveBeenCalled();
  });

  it("优先级、风险和标签组合走分页服务并传递客户端日期", async () => {
    mocks.listTasksPage.mockResolvedValue({ tasks: [{ id: "tagged-1" }], total: 1 });
    const request = new NextRequest(
      "http://localhost/api/tasks?tag=工作&sort=priority_desc&risk=high&page=1&limit=10&asOf=2026-08-15",
    );
    const response = await GET(request);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ tasks: [{ id: "tagged-1" }], total: 1 });
    expect(mocks.listTasksPage).toHaveBeenCalledWith(
      "session-secret",
      expect.objectContaining({ tag: "工作", sort: "priority_desc", risk: "high" }),
      1,
      10,
      request,
      "2026-08-15",
    );
    expect(mocks.listTasks).not.toHaveBeenCalled();
  });
});

describe("POST /api/tasks 带确认标识", () => {
  const key = "a3b8c5c6-6530-4586-b964-555ab6420fd2";
  const draft = { title: "交报告", description: "", status: "todo", priority: "high", dueDate: "2026-12-03" } as const;
  const rows = new Map<string, Task>();

  function submit(body = {}, keyHeader = key, expectedAccount?: string) {
    const request = new NextRequest("http://localhost/api/tasks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": keyHeader,
        ...(expectedAccount === undefined ? {} : { "X-TaskFlow-Account-Id": expectedAccount }),
      },
      body: JSON.stringify({ ...draft, ...body }),
    });
    return POST(request);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    rows.clear();
    mocks.getAppwriteSessionSecret.mockResolvedValue("session-secret");
    mocks.getCurrentAuthEnvelope.mockResolvedValue(authEnvelope);
    mocks.createTask.mockImplementation(async (_session, _user, input, _request, id: string) => {
      if (rows.has(id)) throw new AppwriteRequestError(409, "row_already_exists");
      const task: Task = { ...input, tags: [], dueDate: input.dueDate || undefined, id, createdAt: "2026-12-02" };
      rows.set(id, task);
      return task;
    });
    mocks.getTask.mockImplementation(async (_session, id: string) => {
      const task = rows.get(id);
      if (!task || task.deletedAt) throw new AppwriteRequestError(404, "任务不存在或已删除。");
      return task;
    });
  });

  it("相同确认并发提交时返回同一条任务", async () => {
    const responses = await Promise.all([submit({}, key, "user-1"), submit({}, key.toUpperCase())]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    const [first, second] = await Promise.all(responses.map((response) => response.json()));
    expect(first.task.id).toMatch(/^[a-f0-9]{32}$/);
    expect(first).toEqual(second);
    expect(rows.size).toBe(1);
    expect(mocks.getTask).toHaveBeenLastCalledWith("session-secret", first.task.id, expect.any(NextRequest));
  });

  it("Appwrite 写入后连接中断，按原确认重试能找回任务", async () => {
    const insert = mocks.createTask.getMockImplementation()!;
    mocks.createTask.mockImplementationOnce(async (...args) => {
      await insert(...args);
      throw new TypeError("fetch failed");
    });
    expect((await submit()).status).toBe(500);
    const [persisted] = rows.values();
    expect(persisted.title).toBe(draft.title);
    const replay = await submit();
    expect(replay.status).toBe(200);
    await expect(replay.json()).resolves.toEqual({ task: persisted });
    expect(rows.size).toBe(1);
  });

  it("另一账号或另一确认标识可独立创建相同任务", async () => {
    await submit();
    await submit({}, crypto.randomUUID());
    mocks.getCurrentAuthEnvelope.mockResolvedValue({ user: { ...authEnvelope.user, id: "another-user" } });
    expect((await submit()).status).toBe(201);
    expect(rows.size).toBe(3);
  });

  it("页面账号与当前会话不同时拒绝读写", async () => {
    const response = await submit({}, key, "signed-out-account");
    expect(response.status).toBe(403);
    expect(mocks.createTask).not.toHaveBeenCalled();
    expect(mocks.getTask).not.toHaveBeenCalled();
  });

  it("无截止日期的草稿在以空字符串或省略日期重放时均可恢复", async () => {
    const input = { description: "手动填写时保留的原文", dueDate: "", plannedDate: "" };
    const first = await submit(input);
    const retry = await submit({ ...input, dueDate: undefined, plannedDate: undefined, tags: "" });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(await first.json());
    expect(rows.size).toBe(1);
  });

  it("草稿区分计划日期与截止日期，重试同一确认时检查两者", async () => {
    const plan = { plannedDate: "2026-12-02" };
    const first = await submit(plan);
    expect(first.status).toBe(201);
    const { task } = await first.json();
    expect(task).toMatchObject({ ...plan, dueDate: draft.dueDate });
    expect((await submit(plan)).status).toBe(200);
    expect((await submit({ plannedDate: "2026-12-03" })).status).toBe(409);
    expect((await submit()).status).toBe(409);
    expect(rows.size).toBe(1);
  });

  it("原确认使用不同内容时只返回已存在任务的详情入口", async () => {
    const { task } = await (await submit()).json();
    const conflict = await submit({ priority: "low" });
    expect(conflict.status).toBe(409);
    await expect(conflict.json()).resolves.toEqual({ message: expect.any(String), taskId: task.id });
    expect(rows.get(task.id)?.priority).toBe("high");
  });

  it("任务经其他客户端修改后保留新内容，软删除后不返回详情入口", async () => {
    const { task } = await (await submit()).json();
    rows.set(task.id, { ...task, tags: ["已修改"] });
    expect((await submit()).status).toBe(409);
    rows.set(task.id, { ...task, deletedAt: "2026-12-02" });
    const deleted = await submit();
    expect(deleted.status).toBe(409);
    await expect(deleted.json()).resolves.toEqual({ message: expect.any(String) });
    expect(rows.size).toBe(1);
  });

  it("回读权限不足时隐藏任务 ID，回读暂时失败可用原确认再次恢复", async () => {
    await submit();
    mocks.getTask.mockRejectedValueOnce(new AppwriteRequestError(403, "forbidden"));
    const forbidden = await submit();
    expect(forbidden.status).toBe(409);
    await expect(forbidden.json()).resolves.toEqual({ message: expect.any(String) });
    mocks.getTask.mockRejectedValueOnce(new AppwriteRequestError(503, "unavailable"));
    expect((await submit()).status).toBe(503);
    expect((await submit()).status).toBe(200);
    expect(rows.size).toBe(1);
  });

  it("提交前校验标识、合法日期和草稿字段", async () => {
    expect((await submit({}, "")).status).toBe(400);
    expect((await submit({}, "bad-key")).status).toBe(400);
    for (const fields of [
      { dueDate: "2026-02-31" },
      { plannedDate: "2026-02-31" },
      { status: "done" },
      { evolution: {} },
    ]) {
      expect((await submit(fields)).status).toBe(400);
    }
    expect(mocks.createTask).not.toHaveBeenCalled();
    expect(mocks.getTask).not.toHaveBeenCalled();
  });
});
