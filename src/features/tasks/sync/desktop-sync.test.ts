import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDesktopBridge: vi.fn(),
  requestJson: vi.fn(),
}));

vi.mock("@/shared/lib/api/client", () => ({
  requestJson: mocks.requestJson,
}));

vi.mock("@/shared/lib/desktop/bridge", () => ({
  getDesktopBridge: mocks.getDesktopBridge,
}));

import { flushDesktopSyncQueue, pullDesktopSyncRecords } from "@/features/tasks/sync/desktop-sync";

const task = {
  id: "task-1",
  title: "离线任务",
  description: "",
  status: "todo" as const,
  priority: "medium" as const,
  tags: [],
  createdAt: "2026-10-30T09:00:00.000Z",
  updatedAt: "2026-10-30T09:00:00.000Z",
};

function createBridge() {
  return {
    localTasks: {
      upsert: vi.fn().mockResolvedValue([task]),
    },
    syncQueue: {
      list: vi.fn().mockResolvedValue([
        {
          operationId: "operation-1",
          accountId: "user-1",
          taskId: "task-1",
          operation: "upsert",
          payload: task,
          clientUpdatedAt: task.updatedAt,
          attempts: 0,
          createdAt: task.createdAt,
        },
      ]),
      acknowledge: vi.fn().mockResolvedValue(undefined),
      fail: vi.fn().mockResolvedValue(undefined),
    },
  };
}

describe("flushDesktopSyncQueue", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(["applied", "deleted"])("服务端报告 %s 但缺少本地修改时不确认", async (status) => {
    const bridge = createBridge();
    const [op] = await bridge.syncQueue.list();
    bridge.syncQueue.list.mockResolvedValue([
      { ...op, baseUpdatedAt: task.updatedAt, base: task, payload: { ...task, description: "新说明" } },
    ]);
    mocks.getDesktopBridge.mockReturnValue(bridge);
    mocks.requestJson.mockResolvedValueOnce({
      results: [{ operationId: op.operationId, taskId: task.id, status, task }],
    });
    expect(await flushDesktopSyncQueue("user-1")).toEqual({ processed: 0, failed: 1 });
    expect(bridge.syncQueue.acknowledge).not.toHaveBeenCalled();
    expect(bridge.localTasks.upsert).not.toHaveBeenCalled();
  });

  it("不同内容的 stale 不确认、不导入，保存冲突；相同重放可确认", async () => {
    const bridge = createBridge();
    const [op] = await bridge.syncQueue.list();
    bridge.syncQueue.list.mockResolvedValue([{ ...op, baseUpdatedAt: task.updatedAt, base: task }]);
    mocks.getDesktopBridge.mockReturnValue(bridge);
    const remote = { ...task, description: "网页修改" };
    const result = { operationId: op.operationId, taskId: task.id, status: "stale" };
    mocks.requestJson
      .mockResolvedValueOnce({ results: [{ ...result, task: remote }] })
      .mockResolvedValueOnce({ results: [{ ...result, task }] });
    expect(await flushDesktopSyncQueue("user-1")).toEqual({ processed: 0, failed: 1 });
    expect(mocks.requestJson.mock.calls[0][1].body.operations[0].operation).toBe("checkedUpsert");
    expect(bridge.syncQueue.acknowledge).not.toHaveBeenCalled();
    expect(bridge.localTasks.upsert).not.toHaveBeenCalled();
    expect(bridge.syncQueue.fail).toHaveBeenCalledWith({
      accountId: "user-1",
      failures: [expect.objectContaining({ code: "conflict", remote })],
    });
    expect(await flushDesktopSyncQueue("user-1")).toEqual({ processed: 1, failed: 0 });
  });
  it("旧服务拒绝计划写入时保留队列以便重试", async () => {
    const bridge = createBridge();
    const [operation] = await bridge.syncQueue.list();
    bridge.syncQueue.list.mockResolvedValue([{ ...operation, payload: { ...task, plannedDate: "2026-10-31" } }]);
    mocks.getDesktopBridge.mockReturnValue(bridge);
    mocks.requestJson.mockRejectedValueOnce(new Error("旧版服务"));
    await expect(flushDesktopSyncQueue("user-1")).rejects.toThrow("旧版服务");
    expect(mocks.requestJson.mock.calls[0][1].body.operations[0]).toMatchObject({
      operation: "upsertWithPlan",
      payload: { plannedDate: "2026-10-31" },
    });
    expect(bridge.syncQueue.acknowledge).not.toHaveBeenCalled();
  });

  it("stores structured conflicts with the readable cloud snapshot instead of importing it over local work", async () => {
    const bridge = createBridge();
    mocks.getDesktopBridge.mockReturnValue(bridge);
    const remote = { ...task, description: "另一端已更新" };
    mocks.requestJson.mockResolvedValue({
      results: [
        {
          operationId: "operation-1",
          taskId: task.id,
          status: "error",
          code: "conflict",
          task: remote,
          message: "历史分叉",
        },
      ],
    });
    expect(await flushDesktopSyncQueue("user-1")).toEqual({ processed: 0, failed: 1 });
    expect(bridge.syncQueue.fail).toHaveBeenCalledWith({
      accountId: "user-1",
      failures: [{ operationId: "operation-1", code: "conflict", remote, message: "历史分叉" }],
    });
    expect(bridge.localTasks.upsert).not.toHaveBeenCalled();
    expect(bridge.syncQueue.acknowledge).not.toHaveBeenCalled();
  });

  it("大型快照按容量分批，尚未发送的操作不会被确认", async () => {
    const bridge = createBridge();
    const large = {
      operationId: "operation-1",
      accountId: "user-1",
      taskId: "task-1",
      operation: "upsert",
      payload: { ...task, description: "a".repeat(1100000) },
      clientUpdatedAt: task.updatedAt,
      attempts: 0,
      createdAt: task.createdAt,
    };
    bridge.syncQueue.list.mockResolvedValue([large, { ...large, operationId: "operation-2", taskId: "task-2" }]);
    mocks.getDesktopBridge.mockReturnValue(bridge);
    mocks.requestJson.mockResolvedValue({
      results: [{ operationId: "operation-1", taskId: "task-1", status: "applied", task }],
    });
    expect(await flushDesktopSyncQueue("user-1")).toEqual({ processed: 1, failed: 0 });
    expect(mocks.requestJson.mock.calls[0][1].body.operations).toHaveLength(1);
    expect(bridge.syncQueue.acknowledge).toHaveBeenCalledWith({
      accountId: "user-1",
      operations: [{ operationId: "operation-1" }],
    });
  });

  it("使用原子确认入口，失败时保留队列并记录错误", async () => {
    const original = createBridge();
    const bridge = {
      ...original,
      syncQueue: { ...original.syncQueue, settle: vi.fn().mockRejectedValueOnce(new Error("历史分叉")) },
    };
    mocks.getDesktopBridge.mockReturnValue(bridge);
    mocks.requestJson.mockResolvedValue({
      results: [{ operationId: "operation-1", taskId: "task-1", status: "applied", task }],
    });
    await expect(flushDesktopSyncQueue("user-1")).rejects.toThrow("历史分叉");
    expect(bridge.syncQueue.acknowledge).not.toHaveBeenCalled();
    expect(bridge.localTasks.upsert).not.toHaveBeenCalled();
    expect(bridge.syncQueue.fail).toHaveBeenCalledWith({
      accountId: "user-1",
      failures: [{ operationId: "operation-1", message: "历史分叉" }],
    });
    bridge.syncQueue.settle.mockResolvedValueOnce([task]);
    await expect(flushDesktopSyncQueue("user-1")).resolves.toEqual({ processed: 1, failed: 0 });
  });

  it("提交队列并导入服务端返回的任务后确认操作", async () => {
    const bridge = createBridge();
    mocks.getDesktopBridge.mockReturnValue(bridge);
    mocks.requestJson.mockResolvedValue({
      results: [{ operationId: "operation-1", taskId: "task-1", status: "applied", task }],
    });

    await expect(flushDesktopSyncQueue("user-1")).resolves.toEqual({ processed: 1, failed: 0 });
    expect(mocks.requestJson).toHaveBeenCalledWith(
      "/api/tasks/sync",
      expect.objectContaining({ method: "POST", body: { operations: expect.any(Array) } }),
    );
    expect(bridge.localTasks.upsert).toHaveBeenCalledWith({ accountId: "user-1", tasks: [task] });
    expect(bridge.syncQueue.acknowledge).toHaveBeenCalledWith({
      accountId: "user-1",
      operations: [{ operationId: "operation-1" }],
    });
    expect(bridge.syncQueue.acknowledge.mock.invocationCallOrder[0]).toBeLessThan(
      bridge.localTasks.upsert.mock.invocationCallOrder[0],
    );
    expect(bridge.syncQueue.fail).not.toHaveBeenCalled();
  });

  it("保留服务端失败的操作并记录错误", async () => {
    const bridge = createBridge();
    mocks.getDesktopBridge.mockReturnValue(bridge);
    mocks.requestJson.mockResolvedValue({
      results: [{ operationId: "operation-1", taskId: "task-1", status: "error", message: "服务暂不可用" }],
    });

    await expect(flushDesktopSyncQueue("user-1")).resolves.toEqual({ processed: 0, failed: 1 });
    expect(bridge.syncQueue.acknowledge).not.toHaveBeenCalled();
    expect(bridge.syncQueue.fail).toHaveBeenCalledWith({
      accountId: "user-1",
      failures: [{ operationId: "operation-1", message: "服务暂不可用" }],
    });
  });

  it("请求失败时不确认队列并累加失败记录", async () => {
    const bridge = createBridge();
    mocks.getDesktopBridge.mockReturnValue(bridge);
    mocks.requestJson.mockRejectedValue(new Error("网络不可用"));

    await expect(flushDesktopSyncQueue("user-1")).rejects.toThrow("网络不可用");
    expect(bridge.syncQueue.acknowledge).not.toHaveBeenCalled();
    expect(bridge.syncQueue.fail).toHaveBeenCalledWith({
      accountId: "user-1",
      failures: [{ operationId: "operation-1", message: "网络不可用" }],
    });
  });
});

describe("pullDesktopSyncRecords", () => {
  beforeEach(() => mocks.requestJson.mockReset());
  it("校验每页身份并拒绝混入其他账户的响应", async () => {
    mocks.requestJson
      .mockResolvedValueOnce({ accountId: "alice", tasks: [task], nextCursor: "second" })
      .mockResolvedValueOnce({ accountId: "bob", tasks: [task], nextCursor: null });
    await expect(pullDesktopSyncRecords(null, "alice")).rejects.toThrow("账户");
  });
  it("读取所有页并保留删除记录", async () => {
    mocks.requestJson.mockResolvedValueOnce({ tasks: [task], nextCursor: "page 2" }).mockResolvedValueOnce({
      tasks: [{ ...task, id: "another", deletedAt: "2026-11-05T00:00:00Z" }],
      nextCursor: null,
    });
    const { tasks: records } = await pullDesktopSyncRecords();
    expect(records).toHaveLength(2);
    expect(records[1].deletedAt).toBeTruthy();
    expect(mocks.requestJson).toHaveBeenLastCalledWith("/api/tasks/sync?cursor=page%202", { cache: "no-store" });
  });
  it("整轮分页使用同一增量起点，返回首屏水位", async () => {
    const since = "2026-01-01T00:00:00.000Z";
    mocks.requestJson
      .mockResolvedValueOnce({ tasks: [task], watermark: task.updatedAt, nextCursor: "second" })
      .mockResolvedValueOnce({ tasks: [], nextCursor: null });
    expect(await pullDesktopSyncRecords(since)).toEqual({ tasks: [task], watermark: task.updatedAt });
    expect(mocks.requestJson.mock.calls[1][0]).toBe(
      "/api/tasks/sync?cursor=second&delta=1&since=" + encodeURIComponent(since),
    );
  });
  it("后续页失败或游标重复时拒绝部分结果", async () => {
    mocks.requestJson
      .mockResolvedValueOnce({ tasks: [task], nextCursor: "same" })
      .mockRejectedValueOnce(new Error("断网"));
    await expect(pullDesktopSyncRecords()).rejects.toThrow("断网");
    mocks.requestJson.mockResolvedValue({ tasks: [task], nextCursor: "same" });
    await expect(pullDesktopSyncRecords()).rejects.toThrow("游标");
  });
});
