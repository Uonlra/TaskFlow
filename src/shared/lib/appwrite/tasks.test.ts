import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  appwriteFetch: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/appwrite/env", () => ({
  appwriteDatabaseId: "database-1",
  appwriteTasksTableId: "tasks-1",
  hasAppwriteDatabaseEnv: true,
}));
vi.mock("@/shared/lib/appwrite/request", () => ({
  appwriteFetch: mocks.appwriteFetch,
  AppwriteRequestError: class extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

import {
  buildTaskPageQueryGroups,
  buildTaskSearchText,
  listPlanningTasks,
  listTasksByDueRange,
  listTasksForDashboard,
  updateTask,
  listTasks,
  listTasksPage,
  listSyncTasksPage,
  getTask,
  deleteTask,
} from "@/shared/lib/appwrite/tasks";
import { appwriteTaskRowSchema } from "@/shared/lib/appwrite/schemas/task-row.schema";
import { DEFAULT_TASK_FILTERS } from "@/features/tasks/utils/task-list-query";

const syncRow = (id: string, deletedAt?: string) => ({
  $id: id,
  $createdAt: "2026-11-01T00:00:00Z",
  $updatedAt: "2026-11-05T00:00:00Z",
  title: "任务",
  description: "",
  status: "todo",
  priority: "medium",
  deletedAt,
});
describe("助手任务查询", () => {
  beforeEach(() => mocks.appwriteFetch.mockReset());
  it("只查询一次排期字段，并排除已完成或已删除的记录", async () => {
    mocks.appwriteFetch.mockResolvedValue({
      rows: [
        {
          ...syncRow("review"),
          dueDate: "2026-12-30T00:00:00Z",
          plannedDate: "2026-12-29T00:00:00Z",
          description: "不应读取的字段",
          evolutionJson: "不应解析的历史",
        },
      ],
      total: 32,
    });
    expect(await listPlanningTasks("secret", { activeOnly: true, limit: 30, offset: 0 })).toEqual({
      tasks: [
        {
          id: "review",
          title: "任务",
          status: "todo",
          priority: "medium",
          dueDate: "2026-12-30",
          plannedDate: "2026-12-29",
        },
      ],
      total: 32,
    });
    expect(mocks.appwriteFetch).toHaveBeenCalledOnce();
    const [{ sessionSecret, searchParams }] = mocks.appwriteFetch.mock.calls[0];
    expect(sessionSecret).toBe("secret");
    expect(searchParams.queries).toEqual(
      expect.arrayContaining([
        '{"method":"isNull","attribute":"deletedAt"}',
        '{"method":"notEqual","attribute":"status","values":["done"]}',
        '{"method":"orderAsc","attribute":"dueDate"}',
        '{"method":"limit","values":[30]}',
      ]),
    );
    expect(JSON.parse(searchParams.queries[0])).toEqual({
      method: "select",
      values: ["$id", "title", "taskName", "status", "priority", "dueDate", "plannedDate"],
    });
  });

  it("按用户勾选的 ID 一次读取，空选项不会退回到全部任务", async () => {
    mocks.appwriteFetch.mockResolvedValue({ rows: [], total: 0 });
    const options = { activeOnly: true, offset: 0, limit: 2 };
    expect(await listPlanningTasks("secret", { ...options, ids: [] })).toEqual({ tasks: [], total: 0 });
    await listPlanningTasks("secret", { ...options, ids: ["review", "plan"] });
    expect(mocks.appwriteFetch).toHaveBeenCalledOnce();
    expect(mocks.appwriteFetch.mock.calls[0][0].searchParams.queries).toContain(
      '{"method":"equal","attribute":"$id","values":["review","plan"]}',
    );
  });

  it("按任务日历中的计划或截止日期筛选今天，并支持逾期与优先级", async () => {
    mocks.appwriteFetch.mockResolvedValue({ rows: [], total: 0 });
    const options = { activeOnly: true, offset: 0, limit: 12 };
    await listPlanningTasks("secret", { ...options, plannedOrDueOn: "2026-12-29" });
    const today = mocks.appwriteFetch.mock.calls[0][0].searchParams.queries.map((query: string) => JSON.parse(query));
    expect(today).toContainEqual({
      method: "or",
      values: ["plannedDate", "dueDate"].map((attribute) => ({
        method: "equal",
        attribute,
        values: ["2026-12-29T00:00:00.000Z"],
      })),
    });
    await listPlanningTasks("secret", { ...options, priority: "high", dueBefore: "2026-12-29" });
    const { queries } = mocks.appwriteFetch.mock.calls[1][0].searchParams;
    expect(queries).toContain('{"method":"lessThan","attribute":"dueDate","values":["2026-12-29T00:00:00.000Z"]}');
    expect(queries).toContain('{"method":"equal","attribute":"priority","values":["high"]}');
  });

  it("任务选择器按标题子串搜索并稳定分页", async () => {
    mocks.appwriteFetch.mockResolvedValue({ rows: [], total: 0 });
    await listPlanningTasks("secret", { activeOnly: false, search: "周报", offset: 12, limit: 12 });
    const { queries } = mocks.appwriteFetch.mock.calls[0][0].searchParams;
    expect(queries).toContain('{"method":"contains","attribute":"title","values":["周报"]}');
    expect(queries).toContain('{"method":"orderDesc","attribute":"$updatedAt"}');
    expect(queries).toContain('{"method":"orderAsc","attribute":"$id"}');
    expect(queries).toContain('{"method":"offset","values":[12]}');
  });
});

describe("同步删除和完整分页", () => {
  beforeEach(() => mocks.appwriteFetch.mockReset());
  it("按工作区统计高优先待办，不受页面搜索和分页限制", async () => {
    mocks.appwriteFetch
      .mockResolvedValueOnce({ total: 9, rows: [syncRow("any")] })
      .mockResolvedValueOnce({ total: 3, rows: [{ ...syncRow("done"), status: "done" }] })
      .mockResolvedValueOnce({ total: 2, rows: [{ ...syncRow("high"), priority: "high" }] })
      .mockResolvedValueOnce({ total: 0, rows: [] })
      .mockResolvedValueOnce({ total: 0, rows: [] });

    const page = await listTasksPage("secret", { ...DEFAULT_TASK_FILTERS, query: "不存在" });

    expect(page).toMatchObject({
      tasks: [],
      total: 0,
      categoryCounts: { all: 9, active: 6, done: 3, activeHigh: 2, near: 0 },
    });
    expect(mocks.appwriteFetch).toHaveBeenCalledTimes(5);
    expect(mocks.appwriteFetch.mock.calls[2][0].searchParams.queries).toEqual(
      expect.arrayContaining([
        '{"method":"notEqual","attribute":"status","values":["done"]}',
        '{"method":"equal","attribute":"priority","values":["high"]}',
        '{"method":"isNull","attribute":"deletedAt"}',
      ]),
    );
    expect(mocks.appwriteFetch.mock.calls[2][0].searchParams.queries.join()).not.toContain("searchText");
  });
  it("普通列表跨游标读取全部页，且每页隐藏软删除记录", async () => {
    mocks.appwriteFetch
      .mockResolvedValueOnce({ rows: Array.from({ length: 100 }, (_, i) => syncRow(`task-${i}`)) })
      .mockResolvedValueOnce({ rows: [syncRow("last")] });
    expect(await listTasks("secret")).toHaveLength(101);
    const queries = mocks.appwriteFetch.mock.calls[1][0].searchParams.queries;
    expect(queries).toContain('{"method":"cursorAfter","values":["task-99"]}');
    expect(queries).toContain('{"method":"isNull","attribute":"deletedAt"}');
  });
  it("增量扫描包含边界时间和删除记录，按稳定 ID 分页", async () => {
    const since = "2026-11-05T00:00:00Z";
    mocks.appwriteFetch.mockResolvedValueOnce({ rows: [syncRow("gone", since)] });
    const page = await listSyncTasksPage("secret", undefined, "a", true, since);
    expect(page.tasks[0].deletedAt).toBe(since);
    const queries = mocks.appwriteFetch.mock.calls[0][0].searchParams.queries;
    expect(queries).toContain(JSON.stringify({ method: "greaterThanEqual", attribute: "$updatedAt", values: [since] }));
    expect(queries).toContain(JSON.stringify({ method: "orderAsc", attribute: "$id" }));
  });
  it("同步页保留删除时间，而普通详情返回404", async () => {
    const row = syncRow("gone", "2026-11-05T00:00:00Z");
    mocks.appwriteFetch.mockResolvedValueOnce({ rows: [row] });
    expect((await listSyncTasksPage("secret")).tasks[0].deletedAt).toBe(row.deletedAt);
    expect(mocks.appwriteFetch.mock.calls[0][0].searchParams.queries).not.toContain(
      '{"method":"isNull","attribute":"deletedAt"}',
    );
    mocks.appwriteFetch.mockResolvedValue(row);
    await expect(getTask("secret", "gone")).rejects.toMatchObject({ status: 404 });
    expect((await getTask("secret", "gone", undefined, true)).deletedAt).toBe(row.deletedAt);
  });
  it("删除只写标记和逻辑时间，不物理删除行", async () => {
    mocks.appwriteFetch.mockResolvedValue(syncRow("gone"));
    await deleteTask("secret", "gone", undefined, "2026-11-06T00:00:00Z");
    const deletion = mocks.appwriteFetch.mock.calls.find(([call]) => call.body?.data?.deletedAt);
    expect(deletion?.[0]).toMatchObject({
      method: "PATCH",
      body: {
        transactionId: "gone",
        data: { deletedAt: "2026-11-06T00:00:00Z", syncClientUpdatedAt: "2026-11-06T00:00:00Z" },
      },
    });
  });
});

describe("listTasksByDueRange", () => {
  beforeEach(() => vi.clearAllMocks());

  it("月历与周视图各自按执行日或截止日查询，返回仅设置执行日的任务", async () => {
    mocks.appwriteFetch
      .mockResolvedValueOnce({
        total: 1,
        rows: [
          {
            $id: "plan",
            $createdAt: "2026-08-01T00:00:00Z",
            $updatedAt: "2026-08-01T00:00:00Z",
            title: "执行",
            description: "",
            status: "todo",
            priority: "medium",
            plannedDate: "2026-10-02T00:00:00.000Z",
          },
        ],
      })
      .mockResolvedValue({ total: 0, rows: [] });
    const result = await listTasksByDueRange("session", {
      from: "2026-08-01",
      to: "2026-09-12",
      calendarFrom: "2026-10-01",
      calendarTo: "2026-10-14",
    });
    expect(result.tasks[0]).toMatchObject({ id: "plan", plannedDate: "2026-10-02" });
    const range = JSON.parse(mocks.appwriteFetch.mock.calls[0][0].searchParams.queries[0]);
    expect(range.method).toBe("or");
    expect(
      range.values.map((pair: { values: { attribute: string; values: string[] }[] }) => [
        pair.values[0].attribute,
        pair.values[0].values[0].slice(0, 10),
      ]),
    ).toEqual([
      ["plannedDate", "2026-08-01"],
      ["dueDate", "2026-08-01"],
      ["plannedDate", "2026-10-01"],
      ["dueDate", "2026-10-01"],
    ]);
  });

  it("将日期边界映射为 Appwrite queries，并用轻量查询判断账号是否有任务", async () => {
    mocks.appwriteFetch
      .mockResolvedValueOnce({
        rows: [
          {
            $id: "task-1",
            $createdAt: "2026-08-01T00:00:00.000Z",
            $updatedAt: "2026-08-01T00:00:00.000Z",
            title: "任务",
            description: "",
            status: "todo",
            priority: "high",
            dueDate: "2026-08-10T00:00:00.000Z",
          },
        ],
      })
      .mockResolvedValueOnce({ total: 1, rows: [] })
      .mockResolvedValueOnce({ total: 2, rows: [] })
      .mockResolvedValueOnce({ total: 3, rows: [] });

    const result = await listTasksByDueRange("session-secret", { from: "2026-08-10", to: "2026-08-17" });

    expect(result).toMatchObject({
      hasAnyTasks: true,
      tasks: [{ id: "task-1", dueDate: "2026-08-10" }],
      attention: { overdueCount: 2, nearDueCount: 3 },
    });
    const firstCall = mocks.appwriteFetch.mock.calls[0][0];
    expect(firstCall.searchParams.queries).toEqual([
      '{"method":"isNotNull","attribute":"dueDate"}',
      '{"method":"greaterThanEqual","attribute":"dueDate","values":["2026-08-10T00:00:00.000Z"]}',
      '{"method":"lessThan","attribute":"dueDate","values":["2026-08-17T00:00:00.000Z"]}',
      '{"method":"orderAsc","attribute":"dueDate"}',
      '{"method":"limit","values":[5000]}',
      '{"method":"isNull","attribute":"deletedAt"}',
    ]);
    expect(mocks.appwriteFetch.mock.calls[1][0].searchParams.queries).toEqual([
      '{"method":"limit","values":[1]}',
      '{"method":"isNull","attribute":"deletedAt"}',
    ]);
    expect(mocks.appwriteFetch.mock.calls[2][0].searchParams.queries).toEqual(
      expect.arrayContaining([
        '{"method":"isNotNull","attribute":"dueDate"}',
        '{"method":"notEqual","attribute":"status","values":["done"]}',
        '{"method":"limit","values":[1]}',
      ]),
    );
    expect(mocks.appwriteFetch.mock.calls[3][0].searchParams.queries).toEqual(
      expect.arrayContaining([
        '{"method":"isNotNull","attribute":"dueDate"}',
        '{"method":"notEqual","attribute":"status","values":["done"]}',
        '{"method":"limit","values":[1]}',
      ]),
    );
  });
});

describe("Appwrite task response schema", () => {
  it("rejects an unknown task status at the external data boundary", () => {
    expect(() =>
      appwriteTaskRowSchema.parse({
        $id: "task-1",
        $createdAt: "2026-08-01T00:00:00.000Z",
        $updatedAt: "2026-08-01T00:00:00.000Z",
        title: "任务",
        description: "",
        status: "unknown",
        priority: "high",
      }),
    ).toThrow();
  });
});

describe("buildTaskPageQueryGroups", () => {
  it("日期范围优先于临近筛选，排序以 ID 打破同一创建时间的平局", () => {
    const [queries] = buildTaskPageQueryGroups(
      {
        ...DEFAULT_TASK_FILTERS,
        date: "2026-08-10",
        due: "near",
        priority: "high",
        sort: "created_desc",
      },
      "2026-08-17",
    );

    expect(queries.map((query) => JSON.parse(query))).toEqual([
      { method: "notEqual", attribute: "status", values: ["done"] },
      { method: "equal", attribute: "priority", values: ["high"] },
      {
        method: "and",
        values: [
          { method: "greaterThanEqual", attribute: "dueDate", values: ["2026-08-10T00:00:00.000Z"] },
          { method: "lessThan", attribute: "dueDate", values: ["2026-08-11T00:00:00.000Z"] },
        ],
      },
      { method: "orderDesc", attribute: "$createdAt" },
      { method: "orderAsc", attribute: "$id" },
    ]);
  });

  it("优先级排序依次读取高、中、低三个不重叠的任务组", () => {
    const groups = buildTaskPageQueryGroups({ ...DEFAULT_TASK_FILTERS, sort: "priority_desc" });
    expect(groups.map((queries) => JSON.parse(queries[1]).values[0])).toEqual(["high", "medium", "low"]);
    expect(groups.every((queries) => queries.at(-1) === '{"method":"orderAsc","attribute":"$id"}')).toBe(true);
  });
});

describe("buildTaskSearchText", () => {
  it("组合标题、描述和去重后的标签内容", () => {
    expect(buildTaskSearchText("  项目复盘 ", "整理结论", ["工作", "重要"])).toBe("项目复盘 整理结论 工作 重要");
  });
});

describe("网页任务编辑", () => {
  beforeEach(() => vi.clearAllMocks());

  it("清除桌面同步时间，后续冲突以服务端更新时间为准", async () => {
    mocks.appwriteFetch.mockResolvedValue({
      $id: "task-1",
      $createdAt: "2026-10-30T08:00:00.000Z",
      $updatedAt: "2026-10-30T09:00:00.000Z",
      title: "网页编辑",
      description: "",
      status: "todo",
      priority: "medium",
    });

    await updateTask("session-secret", "task-1", {
      title: "网页编辑",
      description: "",
      status: "todo",
      priority: "medium",
    });

    const update = mocks.appwriteFetch.mock.calls.find(
      ([call]) => call.body?.data && "syncClientUpdatedAt" in call.body.data,
    );
    expect(update?.[0].body.data.syncClientUpdatedAt).toBeNull();
  });
});

describe("listTasksForDashboard", () => {
  beforeEach(() => vi.clearAllMocks());

  it("只选择总览字段并按活动范围发送日期 OR 查询", async () => {
    mocks.appwriteFetch
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ total: 0, rows: [] });

    const result = await listTasksForDashboard("session-secret", "week");

    expect(result).toEqual({ tasks: [], paceTasks: [], hasAnyTasks: false });
    const scopedCall = mocks.appwriteFetch.mock.calls[0][0];
    expect(scopedCall.searchParams.queries).toHaveLength(4);
    expect(scopedCall.searchParams.queries[0]).toContain('"method":"or"');
    expect(scopedCall.searchParams.queries[1]).toContain('"method":"select"');
    expect(scopedCall.searchParams.queries[2]).toBe('{"method":"limit","values":[5000]}');
    expect(mocks.appwriteFetch.mock.calls[1][0].searchParams.queries[0]).toContain('"method":"or"');
    expect(mocks.appwriteFetch.mock.calls[1][0].searchParams.queries[1]).toContain('"method":"select"');
    expect(mocks.appwriteFetch.mock.calls[1][0].searchParams.queries[2]).toBe('{"method":"limit","values":[5000]}');
    expect(mocks.appwriteFetch.mock.calls[2][0].searchParams.queries).toEqual([
      '{"method":"limit","values":[1]}',
      '{"method":"isNull","attribute":"deletedAt"}',
    ]);
  });
});
