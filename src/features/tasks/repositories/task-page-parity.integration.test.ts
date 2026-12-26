import { createRequire } from "node:module";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/tasks/route";
import { DesktopTaskRepository } from "@/features/tasks/repositories/desktop-task-repository";
import { RemoteTaskRepository } from "@/features/tasks/repositories/remote-task-repository";
import { useTaskStore } from "@/features/tasks/store/task-store";
import type { TaskFilters } from "@/features/tasks/types/task-filters";
import type { Task } from "@/features/tasks/types/task.types";
import { DEFAULT_TASK_FILTERS, getTaskPage, type TaskPageResult } from "@/features/tasks/utils/task-list-query";
import { getTask, listSyncTasksPage } from "@/shared/lib/appwrite/tasks";
import { SyncAppwrite } from "../../../../test/fixtures/sync-appwrite";

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/appwrite/env", () => ({
  hasAppwriteAuthEnv: true,
  hasAppwriteDatabaseEnv: true,
  hasAppwritePublicEnv: true,
  appwriteProjectId: "project",
  appwriteDatabaseId: "db",
  appwriteTasksTableId: "tasks",
  appwriteEndpoint: "https://appwrite.invalid",
}));
vi.mock("@/shared/lib/appwrite/session", () => ({ getAppwriteSessionSecret: async () => "test-session" }));

const load = createRequire(import.meta.url);
const Database = load("better-sqlite3-multiple-ciphers");
const { initializeTaskTables } = load("../../../../electron/task-tables.cjs");
const { upsertLocalTasks, listLocalTasks } = load("../../../../electron/local-tasks.cjs");
const desktop = new DesktopTaskRepository();
const web = new RemoteTaskRepository();
const day = "2026-08-15";
const createdAt = "2026-08-10T12:00:00.000Z";
const laterCreation = "2026-08-11T12:00:00.000Z";
const laterUpdate = "2026-08-12T12:00:00.000Z";
const accountId = "account";

function task(id: string, values: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
    description: "",
    tags: [],
    status: "todo",
    priority: "medium",
    createdAt,
    updatedAt: createdAt,
    ...values,
  };
}

const dataset = [
  task("g", { status: "in_progress", dueDate: "2026-08-19" }),
  task("a", { priority: "high", dueDate: "2026-08-14", tags: ["Work计划"], title: "项目" }),
  task("f", { priority: "low", dueDate: "2026-08-18", createdAt: laterCreation, updatedAt: laterUpdate }),
  task("d", { status: "done", priority: "high", dueDate: "2026-08-14", createdAt: "2026-08-08T12:00:00.000Z" }),
  task("b", { priority: "low", dueDate: day, title: "WORK 复盘", description: "项目" }),
  task("e", { priority: "high", createdAt: laterCreation, updatedAt: laterUpdate }),
  task("h", { status: "done", priority: "low" }),
  task("c", { status: "in_progress", dueDate: "2026-08-16", tags: ["Workshop"] }),
  task("deleted", { priority: "high", dueDate: day, tags: ["Work"], deletedAt: createdAt }),
];

let cloud: SyncAppwrite;
let db: InstanceType<typeof Database>;

function seed(items: Task[]) {
  for (const item of items) {
    cloud.rows.set(item.id, {
      ...item,
      $id: item.id,
      $createdAt: item.createdAt,
      $updatedAt: item.updatedAt ?? item.createdAt,
      dueDate: item.dueDate ? `${item.dueDate}T00:00:00.000Z` : null,
    });
  }
  upsertLocalTasks(db, accountId, items);
  // Seed the normal guest storage, then enable the real SQLite-backed repository.
  vi.stubGlobal("window", { sessionStorage: { getItem: () => JSON.stringify(items) } });
  useTaskStore.getState().hydrateGuestTasks();
  vi.stubGlobal("window", {
    taskflowDesktop: {
      isDesktop: true,
      workspace: { get: async () => ({ accountId, syncEnabled: false }) },
      localTasks: { list: async ({ accountId: owner }: { accountId: string }) => listLocalTasks(db, owner) },
    },
  });
}

beforeEach(() => {
  cloud = new SyncAppwrite();
  db = new Database(":memory:");
  initializeTaskTables(db);
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, "http://taskflow.invalid");
    if (url.hostname === "appwrite.invalid") return cloud.respond(url, init);
    if (url.pathname !== "/api/tasks" || !url.searchParams.has("page"))
      throw new Error("Expected a paginated task request");
    return GET(new NextRequest(url, { signal: init.signal ?? undefined }));
  });
});

afterEach(() => {
  db.close();
  useTaskStore.getState().clearTasks();
  vi.unstubAllGlobals();
});

function comparePage(result: TaskPageResult) {
  return { ...result, tasks: result.tasks.map(({ id }) => id) };
}

const cases: Array<{ name: string; filters: Partial<TaskFilters>; expected: string[] }> = [
  { name: "创建升序", filters: {}, expected: ["d", "a", "b", "c", "g", "h", "e", "f"] },
  { name: "创建降序的时间平局", filters: { sort: "created_desc" }, expected: ["e", "f", "a", "b", "c", "g", "h", "d"] },
  { name: "更新时间的平局", filters: { sort: "updated_desc" }, expected: ["e", "f", "a", "b", "c", "d", "g", "h"] },
  { name: "跨优先级分组", filters: { sort: "priority_desc" }, expected: ["e", "a", "d", "c", "g", "f", "b", "h"] },
  {
    name: "截止排序把已完成和无截止任务放在最后",
    filters: { sort: "due_asc" },
    expected: ["a", "b", "c", "f", "g", "e", "h", "d"],
  },
  { name: "短中文关键词", filters: { query: "项" }, expected: ["a", "b"] },
  { name: "标签筛选不命中标题，忽略大小写和首尾空格", filters: { tag: "  WoRk " }, expected: ["a", "c"] },
  { name: "关键词可命中标签或标题", filters: { query: "WORK" }, expected: ["a", "b", "c"] },
  { name: "高风险且按优先级排序", filters: { risk: "high", sort: "priority_desc" }, expected: ["e", "a"] },
  { name: "中风险可以按优先级或两日截止命中", filters: { risk: "medium" }, expected: ["b", "c", "g"] },
  { name: "低风险可以按优先级或四日截止命中", filters: { risk: "low" }, expected: ["b", "c", "f"] },
  { name: "逾期排除已完成", filters: { risk: "overdue" }, expected: ["a"] },
  { name: "近期包含当天与第三天", filters: { due: "near", sort: "due_asc" }, expected: ["b", "c", "f"] },
  { name: "显式日期优先于相对截止条件", filters: { date: "2026-08-14", due: "near" }, expected: ["d", "a"] },
  { name: "本周从周一开始", filters: { range: "week" }, expected: ["d", "a", "b", "c"] },
  { name: "无筛选默认只显示未完成", filters: { status: "active" }, expected: ["a", "b", "c", "g", "e", "f"] },
  { name: "已完成还可按优先级过滤", filters: { status: "done", priority: "high" }, expected: ["d"] },
  { name: "零结果", filters: { query: "不存在" }, expected: [] },
];

it.each(cases)("$name 在 Web、访客、Electron 中按页保持一致", async ({ filters, expected }) => {
  seed(dataset);
  const applied: TaskFilters = { ...DEFAULT_TASK_FILTERS, status: "all", ...filters };
  const pageSize = 2;
  const lastPage = Math.max(1, Math.ceil(expected.length / pageSize));
  for (const requestedPage of [...Array.from({ length: lastPage }, (_, index) => index + 1), 10 ** 12]) {
    const page = Math.min(requestedPage, lastPage);
    const guest = getTaskPage(useTaskStore.getState().tasks, applied, requestedPage, pageSize, day);
    const online = await web.listPage(applied, requestedPage, { asOf: day, pageSize });
    const local = await desktop.listPage(applied, requestedPage, { asOf: day, pageSize });
    expect(comparePage(guest)).toEqual({
      tasks: expected.slice((page - 1) * pageSize, page * pageSize),
      total: expected.length,
      hasNext: page < lastPage,
      page,
      pageSize,
      categoryCounts: { all: 8, active: 6, done: 2, near: 3, activeHigh: 2 },
    });
    expect(comparePage(online)).toEqual(comparePage(guest));
    expect(comparePage(local)).toEqual(comparePage(guest));
  }
});

it("文本查询跨游标读取必要字段，只为当前页补充摘要字段和演进标记", async () => {
  seed([
    ...Array.from({ length: 55 }, (_, index) => task(`candidate-${String(index).padStart(2, "0")}`)),
    task("last", { title: "唯一命中的任务" }),
  ]);
  const result = await web.listPage({ ...DEFAULT_TASK_FILTERS, query: "唯一" }, 1, { asOf: day, pageSize: 2 });
  expect(result.tasks.map(({ id }) => id)).toEqual(["last"]);
  expect(result.total).toBe(1);
  const searches = cloud.listQueries.filter((queries) =>
    queries.some(
      (query) =>
        query.method === "select" && query.values?.includes("description") && !query.values.includes("plannedDate"),
    ),
  );
  expect(searches).toHaveLength(2);
  expect(searches[1]).toContainEqual({ method: "cursorAfter", values: ["candidate-49"] });
  const hydrated = cloud.listQueries.filter((queries) =>
    queries.some((query) => query.method === "select" && query.values?.includes("plannedDate")),
  );
  expect(hydrated).toHaveLength(1);
  expect(hydrated[0]).toContainEqual({ method: "equal", attribute: "$id", values: ["last"] });
  expect(cloud.listQueries.flat()).not.toContainEqual(
    expect.objectContaining({ method: "select", values: expect.arrayContaining(["evolutionJson"]) }),
  );
  expect(cloud.listQueries.find((queries) => queries.some(({ attribute }) => attribute === "evolutionJson"))).toEqual(
    expect.arrayContaining([
      { method: "equal", attribute: "$id", values: ["last"] },
      { method: "isNotNull", attribute: "evolutionJson" },
      { method: "select", values: ["$id"] },
    ]),
  );
});

it("损坏的演进历史仍可分页和搜索，详情与同步继续拒绝该历史", async () => {
  seed([task("evolution", { title: "项目演进" }), task("ordinary", { title: "项目跟进" })]);
  cloud.rows.get("evolution")!.evolutionJson = "{invalid";

  for (const filters of [DEFAULT_TASK_FILTERS, { ...DEFAULT_TASK_FILTERS, query: "项" }]) {
    const first = await web.listPage(filters, 1, { asOf: day, pageSize: 1 });
    const second = await web.listPage(filters, 2, { asOf: day, pageSize: 1 });
    expect(first).toMatchObject({
      tasks: [{ id: "evolution", hasEvolution: true }],
      total: 2,
      page: 1,
      hasNext: true,
      categoryCounts: { all: 2, active: 2 },
    });
    expect(first.tasks[0]).not.toHaveProperty("evolution");
    expect(second).toMatchObject({ tasks: [{ id: "ordinary" }], total: 2, page: 2, hasNext: false });
    expect(second.tasks[0]).not.toHaveProperty("hasEvolution");
  }

  await expect(getTask("test-session", "evolution")).rejects.toThrow();
  await expect(listSyncTasksPage("test-session")).rejects.toThrow();
});

it("基础字段异常只影响当前记录，筛选仍可跨过坏记录并提示部分结果", async () => {
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    seed([
      ...Array.from({ length: 50 }, (_, index) => task(`candidate-${String(index).padStart(2, "0")}`)),
      task("last", { title: "项目末尾任务" }),
    ]);
    Object.assign(cloud.rows.get("candidate-49")!, { tags: "broken" });

    const page = await web.listPage(DEFAULT_TASK_FILTERS, 2, { asOf: day, pageSize: 49 });
    expect(page).toMatchObject({
      tasks: [{ id: "last" }],
      total: 51,
      page: 2,
      hasNext: false,
      hasUnavailableTasks: true,
      categoryCounts: { all: 51, active: 51 },
    });
    const search = await web.listPage({ ...DEFAULT_TASK_FILTERS, query: "项" }, 1, { asOf: day, pageSize: 1 });
    expect(search).toMatchObject({ tasks: [{ id: "last" }], total: 1, hasUnavailableTasks: true });
    expect(warning).toHaveBeenCalledWith("[tasks] Invalid Appwrite list row", { id: "candidate-49", fields: ["tags"] });
  } finally {
    warning.mockRestore();
  }
});
