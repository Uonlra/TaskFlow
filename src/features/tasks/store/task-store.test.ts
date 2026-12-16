// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import type { Task } from "@/features/tasks/types/task.types";
import { taskEditValues, type TaskFormValues } from "@/features/tasks/schemas/task-schema";
import { ApiRequestError } from "@/shared/lib/api/client";
import { GUEST_TASKS_STORAGE_KEY, useTaskStore } from "@/features/tasks/store/task-store";
import { branchTransferFixture } from "../../../../test/fixtures/task-branch-transfer";
import { transferTaskBranch } from "@/features/tasks/domain/task-evolution-storage";

const repositoryMocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  updateStatus: vi.fn(),
  delete: vi.fn(),
  executeEvolution: vi.fn(),
  transferBranch: vi.fn(),
}));

vi.mock("@/features/tasks/repositories/remote-task-repository", () => ({
  remoteTaskRepository: repositoryMocks,
}));

vi.mock("@/shared/lib/appwrite/env", () => ({
  hasAppwritePublicEnv: true,
}));

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: "task-1",
  title: "测试任务",
  description: "测试说明",
  status: "todo",
  priority: "medium",
  tags: [],
  createdAt: "2026-08-01T10:00:00.000Z",
  updatedAt: "2026-08-01T10:00:00.000Z",
  ...overrides,
});

const formValues: TaskFormValues = {
  title: "新任务",
  description: "新任务说明",
  status: "todo",
  priority: "high",
  tags: "测试，学习",
  dueDate: "",
};

it("网页编辑仅在冲突时读取这一项的新值，读取失败也不自动重试写入", async () => {
  const input = { ...taskEditValues(makeTask()), description: "我的记录" };
  const conflict = new ApiRequestError("冲突", 409);
  repositoryMocks.update
    .mockRejectedValueOnce(conflict)
    .mockRejectedValueOnce(conflict)
    .mockRejectedValueOnce(new ApiRequestError("网络失败", 503));
  repositoryMocks.get
    .mockResolvedValueOnce(makeTask({ description: "其他记录" }))
    .mockRejectedValueOnce(new Error("暂时离线"));
  const save = () => useTaskStore.getState().updateTask("task-1", input, "user");
  await expect(save()).rejects.toMatchObject({ fields: ["description"], latest: { description: "其他记录" } });
  await expect(save()).rejects.toBe(conflict);
  await expect(save()).rejects.toThrow("网络失败");
  expect(repositoryMocks.get).toHaveBeenCalledWith("task-1");
  expect(repositoryMocks.get).toHaveBeenCalledTimes(2);
  expect(repositoryMocks.update).toHaveBeenCalledTimes(3);
});

afterEach(() => {
  window.sessionStorage.removeItem(GUEST_TASKS_STORAGE_KEY);
  useTaskStore.setState({
    tasks: [],
    hasLoadedTasks: false,
    isLoading: false,
    error: null,
    lastLoadedUserId: null,
  });

  vi.clearAllMocks();
});

describe("task store", () => {
  it("登出后迟到的账号列表不会覆盖当前标签页的访客任务", async () => {
    let finish!: (tasks: Task[]) => void;
    repositoryMocks.list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const loading = useTaskStore.getState().syncTasks("old-account");
    await vi.waitFor(() => expect(repositoryMocks.list).toHaveBeenCalled());
    expect(useTaskStore.getState().hasLoadedTasks).toBe(false);
    const guest = makeTask({ id: "guest-task" });
    window.sessionStorage.setItem(GUEST_TASKS_STORAGE_KEY, JSON.stringify([guest]));
    useTaskStore.getState().hydrateGuestTasks();
    finish([makeTask({ id: "old-account-private-task" })]);
    await loading;
    expect(useTaskStore.getState().tasks).toEqual([guest]);
    expect(useTaskStore.getState().lastLoadedUserId).toBeNull();
    expect(useTaskStore.getState().hasLoadedTasks).toBe(true);
  });
  it("saves both guest tasks together, restores their links and does not duplicate a retried transfer", async () => {
    const { task, command } = branchTransferFixture();
    useTaskStore.setState({ tasks: [task] });
    const saved = await useTaskStore.getState().executeEvolution(task.id, command);
    expect(useTaskStore.getState().tasks).toHaveLength(2);
    expect(await useTaskStore.getState().executeEvolution(task.id, command)).toEqual(saved);
    expect(useTaskStore.getState().tasks).toHaveLength(2);
    useTaskStore.setState({ tasks: [] });
    useTaskStore.getState().hydrateGuestTasks();
    expect(useTaskStore.getState().tasks).toHaveLength(2);
    expect(
      useTaskStore.getState().tasks.find((item) => item.id === task.id)?.evolution?.branches[0].transferredTaskId,
    ).toBeTruthy();
    expect(useTaskStore.getState().tasks.find((item) => item.id !== task.id)?.evolution?.origin?.taskId).toBe(task.id);
  });

  it("leaves both the guest task collection and storage intact when transfer persistence fails", async () => {
    const { task, command } = branchTransferFixture();
    useTaskStore.setState({ tasks: [task] });
    const before = useTaskStore.getState().tasks;
    const stored = window.sessionStorage.getItem(GUEST_TASKS_STORAGE_KEY);
    const spy = vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem").mockImplementationOnce(() => {
      throw new Error("quota");
    });
    try {
      await expect(useTaskStore.getState().executeEvolution(task.id, command)).rejects.toThrow("本地保存失败");
      expect(useTaskStore.getState().tasks).toBe(before);
      expect(window.sessionStorage.getItem(GUEST_TASKS_STORAGE_KEY)).toBe(stored);
    } finally {
      spy.mockRestore();
    }
  });

  it("adds both committed remote records to the Store even when neither was in its current page", async () => {
    const { task, command } = branchTransferFixture();
    const result = transferTaskBranch(task, command, task.createdAt);
    repositoryMocks.transferBranch.mockResolvedValue(result);
    expect(await useTaskStore.getState().executeEvolution(task.id, command, "user-1")).toEqual(result.source);
    expect(useTaskStore.getState().tasks).toEqual(expect.arrayContaining([result.source, result.task]));
    expect(repositoryMocks.executeEvolution).not.toHaveBeenCalled();
  });

  it("从详情页修改尚未包含在本地分页集合的任务时保留服务端新记录", async () => {
    const updated = makeTask({ id: "detail-only", title: "详情页新内容" });
    repositoryMocks.update.mockResolvedValue(updated);
    await useTaskStore.getState().updateTask(updated.id, formValues, "user-1");
    expect(useTaskStore.getState().tasks).toEqual([updated]);
  });
  it("访客演进刷新后恢复，重复提交不重复记账，旧状态入口不能绕过验收", async () => {
    const id = await useTaskStore.getState().createTaskAsync(formValues);
    const command = {
      operationId: "branch",
      expectedRevision: 0,
      action: { type: "create_branch" as const, title: "方案 A", question: "是否有效？" },
    };
    const saved = await useTaskStore.getState().executeEvolution(id, command);
    useTaskStore.setState({ tasks: [] });
    useTaskStore.getState().hydrateGuestTasks();
    expect(useTaskStore.getState().tasks[0]).toEqual(saved);
    expect(await useTaskStore.getState().executeEvolution(id, command)).toEqual(saved);
    await expect(useTaskStore.getState().updateTaskStatus(id, "done")).rejects.toThrow("验收");
  });

  it("访客存储失败时不提交内存状态或演进历史", async () => {
    const id = await useTaskStore.getState().createTaskAsync(formValues);
    const before = useTaskStore.getState().tasks;
    const stored = window.sessionStorage.getItem(GUEST_TASKS_STORAGE_KEY);
    const spy = vi.spyOn(Object.getPrototypeOf(window.sessionStorage), "setItem").mockImplementationOnce(() => {
      throw new Error("quota");
    });
    try {
      await expect(
        useTaskStore.getState().executeEvolution(id, {
          operationId: "b",
          expectedRevision: 0,
          action: { type: "create_branch", title: "方案", question: "问题" },
        }),
      ).rejects.toThrow("本地保存失败");
      expect(useTaskStore.getState().tasks).toBe(before);
      expect(window.sessionStorage.getItem(GUEST_TASKS_STORAGE_KEY)).toBe(stored);
    } finally {
      spy.mockRestore();
    }
  });
  it("initializeTasks 写入服务端预取数据并规范化 tags", () => {
    useTaskStore.getState().initializeTasks(
      [
        makeTask({
          id: "prefetched-task",
          tags: null as unknown as string[],
        }),
      ],
      "user-1",
    );

    expect(useTaskStore.getState()).toEqual(
      expect.objectContaining({
        tasks: [expect.objectContaining({ id: "prefetched-task", tags: [] })],
        isLoading: false,
        error: null,
        lastLoadedUserId: "user-1",
      }),
    );
  });

  it("initializeTasks 不覆盖同一用户已经更新的客户端数据", () => {
    const clientTask = makeTask({ id: "client-task", title: "客户端已更新" });
    useTaskStore.setState({
      tasks: [clientTask],
      hasLoadedTasks: true,
      lastLoadedUserId: "user-1",
    });

    useTaskStore.getState().initializeTasks([makeTask({ id: "stale-prefetched-task" })], "user-1");

    expect(useTaskStore.getState().tasks).toEqual([clientTask]);
  });

  it("syncTasks 获取任务后写入 store，并规范化 tags", async () => {
    repositoryMocks.list.mockResolvedValue([
      makeTask({
        id: "remote-task",
        tags: null as unknown as string[],
      }),
    ]);

    await useTaskStore.getState().syncTasks("user-1");

    const state = useTaskStore.getState();

    expect(state.tasks).toEqual([
      expect.objectContaining({
        id: "remote-task",
        tags: [],
      }),
    ]);
    expect(state.lastLoadedUserId).toBe("user-1");
    expect(state.isLoading).toBe(false);
  });

  it("createTaskAsync 创建任务后将任务放到 store 开头", async () => {
    const createdTask = makeTask({
      id: "created-task",
      title: "新任务",
      tags: ["测试", "学习"],
    });

    repositoryMocks.create.mockResolvedValue(createdTask);

    const taskId = await useTaskStore.getState().createTaskAsync(formValues, "user-1");

    expect(taskId).toBe("created-task");
    expect(repositoryMocks.create).toHaveBeenCalledWith(formValues, undefined);
    expect(useTaskStore.getState().tasks[0]).toEqual(createdTask);
  });

  it("重放同一次助手确认时传递账号和标识，列表仅有一条任务", async () => {
    const task = makeTask({ id: "confirmed-task" });
    repositoryMocks.create.mockResolvedValue(task);
    const key = crypto.randomUUID();
    const store = useTaskStore.getState();
    const ids = await Promise.all([
      store.createTaskAsync(formValues, "user-1", key),
      store.createTaskAsync(formValues, "user-1", key),
    ]);
    expect(ids).toEqual([task.id, task.id]);
    expect(repositoryMocks.create).toHaveBeenCalledWith(formValues, {
      confirmation: { accountId: "user-1", idempotencyKey: key },
    });
    expect(useTaskStore.getState().tasks).toEqual([task]);
  });

  it("登出后到达的创建响应不向访客任务列表插入上一账号的任务", async () => {
    let finish!: (task: Task) => void;
    repositoryMocks.create.mockImplementationOnce(() => new Promise<Task>((resolve) => (finish = resolve)));
    const pending = useTaskStore.getState().createTaskAsync(formValues, "user-1");
    const guest = makeTask({ id: "guest-task" });
    window.sessionStorage.setItem(GUEST_TASKS_STORAGE_KEY, JSON.stringify([guest]));
    useTaskStore.getState().hydrateGuestTasks();

    finish(makeTask({ id: "private-task" }));
    await expect(pending).resolves.toBe("private-task");
    expect(useTaskStore.getState().tasks.map((task) => task.id)).toEqual(["guest-task"]);
  });

  it("deleteTask 删除远程任务后从 store 移除", async () => {
    useTaskStore.setState({
      tasks: [makeTask({ id: "task-to-delete" }), makeTask({ id: "task-to-keep" })],
    });

    repositoryMocks.delete.mockResolvedValue(undefined);

    await useTaskStore.getState().deleteTask("task-to-delete", "user-1");

    expect(repositoryMocks.delete).toHaveBeenCalledWith("task-to-delete");

    expect(useTaskStore.getState().tasks).toEqual([
      expect.objectContaining({
        id: "task-to-keep",
      }),
    ]);
  });

  it("updateTaskStatus 更新任务状态并发送 PATCH 请求", async () => {
    const updatedTask = makeTask({
      id: "task-to-update",
      status: "done",
      completedAt: "2026-08-14T10:00:00.000Z",
    });

    useTaskStore.setState({
      tasks: [makeTask({ id: "task-to-update" })],
    });

    repositoryMocks.updateStatus.mockResolvedValue(updatedTask);

    await useTaskStore.getState().updateTaskStatus("task-to-update", "done", "user-1");

    expect(repositoryMocks.updateStatus).toHaveBeenCalledWith("task-to-update", "done");

    expect(useTaskStore.getState().tasks[0]).toEqual(updatedTask);
  });

  it("syncTasks 请求失败时保存错误并结束加载状态", async () => {
    repositoryMocks.list.mockRejectedValue(new Error("网络暂时不可用"));

    await useTaskStore.getState().syncTasks("user-1");

    const state = useTaskStore.getState();

    expect(state.error).toBe("网络暂时不可用");
    expect(state.isLoading).toBe(false);
  });

  it("API 返回错误响应时抛出服务端错误信息", async () => {
    repositoryMocks.create.mockRejectedValue(new Error("任务保存失败。"));

    await expect(useTaskStore.getState().createTaskAsync(formValues, "user-1")).rejects.toThrow("任务保存失败。");

    expect(useTaskStore.getState().tasks).toEqual([]);
  });

  it("updateTask 编辑任务后替换 store 中的旧任务", async () => {
    const updatedTask = makeTask({
      id: "task-to-update",
      title: "更新后的任务",
      description: "更新后的说明",
      priority: "high",
    });

    useTaskStore.setState({
      tasks: [makeTask({ id: "task-to-update" })],
    });

    repositoryMocks.update.mockResolvedValue(updatedTask);

    await useTaskStore.getState().updateTask("task-to-update", formValues, "user-1");

    expect(repositoryMocks.update).toHaveBeenCalledWith("task-to-update", formValues);
    expect(useTaskStore.getState().tasks).toEqual([updatedTask]);
  });

  it("没有用户时同步会清空 store 且不请求 API", async () => {
    useTaskStore.setState({
      tasks: [makeTask()],
      lastLoadedUserId: "old-user",
    });
    await useTaskStore.getState().syncTasks();

    expect(repositoryMocks.list).not.toHaveBeenCalled();
    expect(useTaskStore.getState().tasks).toEqual([]);
    expect(useTaskStore.getState().lastLoadedUserId).toBeNull();
  });

  it("未登录创建任务时写入当前标签页且不请求 API", async () => {
    const taskId = await useTaskStore.getState().createTaskAsync(formValues);

    expect(taskId).toBe(useTaskStore.getState().tasks[0]?.id);
    expect(useTaskStore.getState().tasks[0]).toEqual(
      expect.objectContaining({ title: "新任务", tags: ["测试", "学习"] }),
    );
    expect(window.sessionStorage.getItem(GUEST_TASKS_STORAGE_KEY)).toContain("新任务");
    expect(repositoryMocks.create).not.toHaveBeenCalled();
  });
});
