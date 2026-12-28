import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { executeTaskEvolution } from "@/features/tasks/domain/task-evolution-storage";
import type { Task } from "@/features/tasks/types/task.types";

const mocks = vi.hoisted(() => ({
  getAppwriteSessionSecret: vi.fn(),
  getCurrentAuthEnvelope: vi.fn(),
  createTask: vi.fn(),
  deleteTask: vi.fn(),
  getTask: vi.fn(),
  updateTask: vi.fn(),
  getSyncWatermark: vi.fn(),
  readSyncTaskRows: vi.fn(),
  readSyncTaskRow: vi.fn(),
  AppwriteRequestError: class MockAppwriteRequestError extends Error {
    status: number;

    constructor(status: number, message = "Appwrite error") {
      super(message);
      this.status = status;
    }
  },
}));

vi.mock("@/shared/lib/appwrite/session", () => ({
  getAppwriteSessionSecret: mocks.getAppwriteSessionSecret,
}));

vi.mock("@/shared/lib/appwrite/server", () => ({
  AppwriteRequestError: mocks.AppwriteRequestError,
  getCurrentAuthEnvelope: mocks.getCurrentAuthEnvelope,
}));

vi.mock("@/shared/lib/appwrite/tasks", () => ({
  createTask: mocks.createTask,
  deleteTask: mocks.deleteTask,
  getTask: mocks.getTask,
  updateTask: mocks.updateTask,
  getSyncWatermark: mocks.getSyncWatermark,
  readSyncTaskRows: mocks.readSyncTaskRows,
  readSyncTaskRow: mocks.readSyncTaskRow,
  mapTaskRow: (row: { $id: string; $createdAt: string; $updatedAt: string }) => ({
    ...row,
    id: row.$id,
    createdAt: row.$createdAt,
    updatedAt: row.$updatedAt,
  }),
}));

import { POST, GET } from "@/app/api/tasks/sync/route";

const authEnvelope = {
  user: {
    id: "user-1",
    email: "demo@example.com",
    name: "测试用户",
    emailVerified: true,
  },
};

function requestFor(operations: unknown) {
  return new NextRequest("http://localhost/api/tasks/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ operations }),
  });
}

function upsertOperation(overrides: Record<string, unknown> = {}) {
  return {
    operationId: "operation-1",
    accountId: "user-1",
    taskId: "task-1",
    operation: "checkedUpsert",
    baseUpdatedAt: null,
    clientUpdatedAt: "2026-10-30T09:00:00.000Z",
    payload: {
      id: "task-1",
      createdAt: "2026-10-29T09:00:00.000Z",
      title: "离线任务",
      description: "描述",
      status: "todo",
      priority: "high",
      tags: ["工作"],
      dueDate: "2026-10-31",
    },
    ...overrides,
  };
}

describe("/api/tasks/sync", () => {
  it.each(["2026-10-30", ""])("独立传递计划执行日的设置和清空 %j", async (plannedDate) => {
    const operation = upsertOperation();
    const payload = { ...operation.payload, plannedDate };
    const updatedAt = "2026-10-29T09:00:00.000Z";
    mocks.getTask.mockResolvedValue({ ...payload, plannedDate: "2026-10-28", updatedAt });
    mocks.updateTask.mockResolvedValue(payload);
    const response = await POST(requestFor([{ ...operation, baseUpdatedAt: updatedAt, payload }]));
    expect((await response.json()).results[0].status).toBe("applied");
    expect(mocks.updateTask.mock.calls[0][2]).toMatchObject({ plannedDate, dueDate: "2026-10-31" });
  });
  it("没有一致基准的分叉和后续历史均返回云端快照，等待客户端核对", async () => {
    const base: Task = {
      id: "task-1",
      title: "知识库",
      description: "",
      status: "todo",
      priority: "medium",
      tags: [],
      createdAt: "2026-10-01T00:00:00.000Z",
    };
    const command = {
      operationId: "branch-a",
      expectedRevision: 0,
      action: { type: "create_branch", title: "A", question: "有效吗？" },
    };
    const local = executeTaskEvolution(base, command, "2026-10-02T00:00:00.000Z");
    const fork = executeTaskEvolution(base, { ...command, operationId: "branch-b" }, "2026-10-02T00:00:00.000Z");
    mocks.getTask.mockResolvedValue(fork);
    const conflicted = await POST(requestFor([upsertOperation({ payload: local })]));
    expect((await conflicted.json()).results[0]).toMatchObject({
      status: "stale",
      task: JSON.parse(JSON.stringify(fork)),
    });
    expect(mocks.updateTask).not.toHaveBeenCalled();
    const newer = executeTaskEvolution(
      local,
      { operationId: "note", expectedRevision: 1, action: { type: "record_progress", note: "继续推进" } },
      "2026-10-03T00:00:00.000Z",
    );
    mocks.getTask.mockResolvedValue(newer);
    const contained = await POST(requestFor([upsertOperation({ payload: local })]));
    expect((await contained.json()).results[0].status).toBe("stale");
  });

  it("删除离线新任务时也保存探索历史", async () => {
    const base: Task = {
      id: "task-1",
      title: "知识库",
      description: "",
      status: "todo",
      priority: "medium",
      tags: [],
      createdAt: "2026-10-01T00:00:00.000Z",
    };
    const saved = executeTaskEvolution(
      base,
      { operationId: "b", expectedRevision: 0, action: { type: "create_branch", title: "A", question: "有效吗？" } },
      "2026-10-02T00:00:00.000Z",
    );
    mocks.getTask.mockRejectedValue(new mocks.AppwriteRequestError(404));
    mocks.createTask.mockResolvedValue({ ...saved, deletedAt: "2026-10-30T09:00:00.000Z" });
    const response = await POST(
      requestFor([
        upsertOperation({ operation: "checkedDelete", payload: { ...saved, deletedAt: "2026-10-30T09:00:00.000Z" } }),
      ]),
    );
    expect((await response.json()).results[0].status).toBe("deleted");
    expect(mocks.createTask).toHaveBeenCalledWith(
      "session-secret",
      "user-1",
      expect.objectContaining({ evolution: saved.evolution }),
      expect.any(NextRequest),
      "task-1",
      expect.any(String),
      expect.any(String),
    );
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAppwriteSessionSecret.mockResolvedValue("session-secret");
    mocks.getCurrentAuthEnvelope.mockResolvedValue(authEnvelope);
  });

  const base = {
    ...upsertOperation().payload,
    description: "",
    priority: "medium",
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-02T00:00:00.000Z",
  };
  const local = { ...base, description: "重要会议记录" };
  const cloud = { ...base, priority: "high", updatedAt: "2026-10-03T00:00:00.000Z" };
  const checked = upsertOperation({
    operation: "checkedUpsert",
    base,
    baseUpdatedAt: base.updatedAt,
    payload: local,
    clientUpdatedAt: "2099-01-01T00:00:00.000Z",
  });
  it("三方合并离线说明与网页优先级，重试不重复写入", async () => {
    const saved = { ...cloud, description: local.description };
    mocks.getTask.mockResolvedValueOnce(cloud).mockResolvedValueOnce(saved);
    mocks.updateTask.mockResolvedValue(saved);
    for (let i = 0; i < 2; i++) {
      const response = await POST(requestFor([checked]));
      expect((await response.json()).results[0]).toMatchObject({ status: "applied", task: saved });
    }
    expect(mocks.updateTask).toHaveBeenCalledTimes(1);
    expect(mocks.updateTask).toHaveBeenCalledWith(
      "session-secret",
      base.id,
      expect.objectContaining({ description: local.description, priority: "high" }),
      expect.any(NextRequest),
      expect.not.stringContaining("2099"),
      "user-1",
      cloud,
    );
  });
  it("同字段分歧和删除与编辑并发均不能覆盖远端", async () => {
    const remote = { ...cloud, description: "网页记录" };
    mocks.getTask.mockResolvedValue(remote);
    for (const op of [
      checked,
      { ...checked, operation: "checkedDelete", payload: { ...local, deletedAt: cloud.updatedAt } },
    ]) {
      const response = await POST(requestFor([op]));
      expect((await response.json()).results[0]).toMatchObject({ status: "stale", task: remote });
    }
    expect(mocks.updateTask).not.toHaveBeenCalled();
    expect(mocks.deleteTask).not.toHaveBeenCalled();
  });
  it("增量首屏在分页前记录水位，后续页沿用起点", async () => {
    mocks.getSyncWatermark.mockResolvedValue(cloud.updatedAt);
    mocks.readSyncTaskRows.mockResolvedValue({
      rows: [{ ...cloud, $id: cloud.id, $createdAt: cloud.createdAt, $updatedAt: cloud.updatedAt }],
      hasMore: false,
    });
    const url = "http://localhost/api/tasks/sync?delta=1&since=" + base.updatedAt;
    expect(await (await GET(new NextRequest(url))).json()).toMatchObject({ watermark: cloud.updatedAt });
    await GET(new NextRequest(url + "&cursor=last"));
    expect(mocks.getSyncWatermark).toHaveBeenCalledTimes(1);
    expect(mocks.readSyncTaskRows).toHaveBeenLastCalledWith(
      "session-secret",
      expect.any(NextRequest),
      "last",
      base.updatedAt,
    );
    expect((await GET(new NextRequest("http://localhost/api/tasks/sync?delta=1&since=invalid"))).status).toBe(400);
  });

  it("未登录时返回 401", async () => {
    mocks.getAppwriteSessionSecret.mockResolvedValue(null);
    mocks.getCurrentAuthEnvelope.mockResolvedValue(null);

    const response = await POST(requestFor([upsertOperation()]));

    expect(response.status).toBe(401);
  });

  it("同步下载需要认证，按游标返回包含删除标记的页", async () => {
    mocks.readSyncTaskRows.mockResolvedValue({
      rows: [
        {
          ...cloud,
          $id: "gone",
          $createdAt: cloud.createdAt,
          $updatedAt: cloud.updatedAt,
          deletedAt: "2026-11-05T00:00:00Z",
        },
      ],
      hasMore: false,
    });
    const response = await GET(new NextRequest("http://localhost/api/tasks/sync?cursor=last"));
    expect((await response.json()).tasks[0].deletedAt).toBeTruthy();
    expect(mocks.readSyncTaskRows).toHaveBeenCalledWith("session-secret", expect.any(NextRequest), "last", undefined);
    mocks.getCurrentAuthEnvelope.mockResolvedValue(null);
    expect((await GET(new NextRequest("http://localhost/api/tasks/sync"))).status).toBe(401);
  });

  it("删除记录阻止旧编辑复活，但允许基于删除版本恢复", async () => {
    const tombstone = {
      id: "task-1",
      title: "已删除",
      updatedAt: "2026-10-30T10:00:00Z",
      syncClientUpdatedAt: "2026-10-30T10:00:00Z",
      deletedAt: "2026-10-30T10:00:00Z",
    };
    mocks.getTask.mockResolvedValue(tombstone);
    expect((await (await POST(requestFor([upsertOperation()]))).json()).results[0]).toMatchObject({
      status: "stale",
      task: { deletedAt: tombstone.deletedAt },
    });
    expect(mocks.updateTask).not.toHaveBeenCalled();
    mocks.updateTask.mockResolvedValue({ id: "task-1", title: "恢复后的编辑" });
    expect(
      (await (await POST(requestFor([upsertOperation({ baseUpdatedAt: tombstone.updatedAt })]))).json()).results[0]
        .status,
    ).toBe("applied");
  });

  it("拒绝不属于当前账户的同步操作", async () => {
    const response = await POST(requestFor([upsertOperation({ accountId: "other-user" })]));

    expect(response.status).toBe(403);
    expect(mocks.getTask).not.toHaveBeenCalled();
  });

  it("远端不存在时使用本地任务 ID 创建任务", async () => {
    mocks.getTask.mockRejectedValue(new mocks.AppwriteRequestError(404));
    mocks.createTask.mockResolvedValue({ id: "task-1", title: "离线任务", updatedAt: "2026-10-30T09:01:00.000Z" });

    const response = await POST(requestFor([upsertOperation()]));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      results: [
        {
          operationId: "operation-1",
          taskId: "task-1",
          status: "applied",
          task: { id: "task-1", title: "离线任务", updatedAt: "2026-10-30T09:01:00.000Z" },
        },
      ],
    });
    expect(mocks.createTask).toHaveBeenCalledWith(
      "session-secret",
      "user-1",
      expect.objectContaining({ tags: "工作" }),
      expect.any(NextRequest),
      "task-1",
      expect.any(String),
      undefined,
    );
  });

  it("远端更新时间更新时跳过旧的本地操作", async () => {
    const remoteTask = {
      id: "task-1",
      title: "远端版本",
      description: "",
      status: "todo",
      priority: "medium",
      tags: [],
      createdAt: "2026-10-29T09:00:00.000Z",
      updatedAt: "2026-10-30T10:00:00.000Z",
    };
    mocks.getTask.mockResolvedValue(remoteTask);

    const response = await POST(requestFor([upsertOperation()]));

    await expect(response.json()).resolves.toEqual({
      results: [{ operationId: "operation-1", taskId: "task-1", status: "stale", task: remoteTask }],
    });
    expect(mocks.updateTask).not.toHaveBeenCalled();
  });

  it("远端不存在时创建删除记录，防止旧离线编辑复活任务", async () => {
    mocks.getTask.mockRejectedValue(new mocks.AppwriteRequestError(404));
    mocks.createTask.mockResolvedValue({ id: "task-2", deletedAt: "2026-10-30T09:00:00.000Z" });

    const response = await POST(
      requestFor([
        {
          operationId: "operation-2",
          accountId: "user-1",
          taskId: "task-2",
          operation: "checkedDelete",
          baseUpdatedAt: null,
          payload: { ...base, id: "task-2", deletedAt: "2026-10-30T09:00:00.000Z" },
        },
      ]),
    );

    await expect(response.json()).resolves.toEqual({
      results: [
        {
          operationId: "operation-2",
          taskId: "task-2",
          status: "deleted",
          task: { id: "task-2", deletedAt: "2026-10-30T09:00:00.000Z" },
        },
      ],
    });
    expect(mocks.deleteTask).not.toHaveBeenCalled();
  });

  it.each(["upsert", "upsertWithPlan", "delete"])("拒绝旧协议 %s，保留旧客户端的队列", async (operation) => {
    const response = await POST(
      requestFor([upsertOperation({ operation, clientUpdatedAt: "2099-01-01T00:00:00.000Z" })]),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "upgrade_required" });
    expect(mocks.getTask).not.toHaveBeenCalled();
    expect(mocks.updateTask).not.toHaveBeenCalled();
    expect(mocks.deleteTask).not.toHaveBeenCalled();
    expect(mocks.createTask).not.toHaveBeenCalled();
  });
});
