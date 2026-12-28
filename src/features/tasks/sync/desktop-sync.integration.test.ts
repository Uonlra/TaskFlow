import { createRequire } from "node:module";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SyncAppwrite } from "../../../../test/fixtures/sync-appwrite";
import { longHistoryFixture } from "../../../../test/fixtures/task-evolution-long-history";
import { restoreTaskEvolution } from "../domain/task-evolution-storage";
import type { AppwriteTaskRow } from "@/shared/lib/appwrite/schemas/task-row.schema";
import type { DesktopSyncQueueBridge } from "@/shared/lib/desktop/bridge";
import type { Task } from "../types/task.types";
import { GET, POST } from "@/app/api/tasks/sync/route";
import { POST as createWebTask } from "@/app/api/tasks/route";
import { PATCH } from "@/app/api/tasks/[id]/route";
import { GET as getSyncState } from "@/app/api/tasks/[id]/sync-state/route";
import { useTaskStore } from "../store/task-store";
import { resolveTaskSyncConflict } from "./task-sync-conflicts";

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/appwrite/env", () => ({
  hasAppwriteAuthEnv: true,
  hasAppwriteDatabaseEnv: true,
  hasAppwritePublicEnv: true,
  appwriteProjectId: "project",
  appwriteDatabaseId: "db",
  appwriteTasksTableId: "tasks",
  appwriteEndpoint: "https://appwrite.invalid",
  appwriteApiKey: "test-rows-write",
}));
vi.mock("@/shared/lib/appwrite/session", () => ({ getAppwriteSessionSecret: async () => "test" }));

const load = createRequire(import.meta.url);
const Database = load("better-sqlite3-multiple-ciphers");
const { initializeTaskTables } = load("../../../../electron/task-tables.cjs");
const tasks = load("../../../../electron/local-tasks.cjs");
const conflicts = load("../../../../electron/sync-conflicts.cjs");
const { connectWorkspace } = load("../../../../electron/workspace.cjs");
const accountId = "account";
const input = {
  title: "会议",
  description: "",
  priority: "medium",
  status: "todo",
  tags: [],
  plannedDate: "2026-02-01",
};

function workspace() {
  const db = new Database(":memory:");
  initializeTaskTables(db);
  const queue: DesktopSyncQueueBridge = {
    list: async ({ accountId, limit }) => tasks.listPendingSyncOperations(db, accountId, limit),
    settle: async ({ accountId, operations, tasks: rows }) =>
      tasks.settleSyncOperations(db, accountId, operations, rows),
    acknowledge: async () => {
      throw new Error("Expected atomic settle");
    },
    fail: async ({ accountId, failures }) => tasks.recordSyncOperationFailures(db, accountId, failures),
    conflicts: async ({ accountId }) => conflicts.readSyncConflicts(db, accountId),
    checkpoint: async ({ accountId }) => tasks.readSyncCheckpoint(db, accountId),
    downloadIssues: async (input) => tasks.readSyncDownloadIssues(db, input),
    applyDownload: async (input) => tasks.applySyncDownload(db, input),
    refreshConflict: async (input) => conflicts.refreshSyncConflict(db, input),
    resolution: async ({ accountId, resolutionId }) => conflicts.readSyncResolution(db, accountId, resolutionId),
    resolve: async (input) => conflicts.resolveSyncConflict(db, input),
  };
  const bridge = {
    isDesktop: true,
    workspace: { get: async () => ({ accountId, syncEnabled: true }) },
    auth: { get: async () => ({ user: { id: accountId } }) },
    syncQueue: queue,
    localTasks: {
      list: async () => tasks.listLocalTasks(db, accountId),
      upsert: async ({ accountId, tasks: rows, watermark }: { accountId: string; tasks: Task[]; watermark?: string }) =>
        tasks.upsertLocalTasks(db, accountId, rows, watermark),
    },
  };
  return {
    db,
    create: () => tasks.createLocalTask(db, accountId, input) as Task,
    get: (id: string) => tasks.getLocalTask(db, accountId, id) as Task | null,
    edit: (id: string, values: Partial<Task>) =>
      tasks.updateLocalTask(db, accountId, id, { ...tasks.getLocalTask(db, accountId, id), ...values }),
    sync: async () => {
      vi.stubGlobal("window", Object.assign(new EventTarget(), { taskflowDesktop: bridge }));
      await useTaskStore.getState().syncCloudTasks(accountId);
    },
    pending: () => queue.list({ accountId }),
    conflicts: () => queue.conflicts!({ accountId }),
    checkpoint: () => queue.checkpoint!({ accountId }),
    issues: () => queue.downloadIssues!({ accountId }),
  };
}

let cloud: SyncAppwrite;
let a: ReturnType<typeof workspace>;
let b: ReturnType<typeof workspace>;
let dropReply: boolean;
let replies: { bytes: number; method: string; retryTask: string | null; deferred: number }[];
beforeEach(() => {
  a = workspace();
  b = workspace();
  cloud = new SyncAppwrite();
  dropReply = false;
  replies = [];
  // Never dispatch a network request, including when developers have set an API base URL.
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, "http://taskflow.invalid");
    if (url.hostname === "appwrite.invalid") return cloud.respond(url, init);
    const req = new NextRequest(url, {
      method: init.method,
      headers: init.headers,
      body: init.body as string | undefined,
    });
    if (url.pathname.endsWith("/sync-state"))
      return getSyncState(req, { params: Promise.resolve({ id: url.pathname.split("/").at(-2)! }) });
    if (url.pathname !== "/api/tasks/sync") throw new Error("Unexpected request: " + url);
    const response = req.method === "GET" ? await GET(req) : await POST(req);
    const json = await response.clone().text();
    const bytes = Buffer.byteLength(json);
    replies.push({
      bytes,
      method: req.method,
      retryTask: url.searchParams.get("retryTask"),
      deferred: JSON.parse(json).results?.filter((row: { taskDeferred?: true }) => row.taskDeferred).length ?? 0,
    });
    if (bytes > 4_500_000) return Response.json({ message: "模拟网关响应太大" }, { status: 413 });
    if (req.method === "POST" && dropReply) {
      dropReply = false;
      throw new Error("响应丢失");
    }
    return response;
  });
});
afterEach(() => {
  a.db.close();
  b.db.close();
  vi.unstubAllGlobals();
  useTaskStore.getState().clearTasks();
});

async function sharedTask() {
  const { id } = a.create();
  await a.sync();
  await b.sync();
  return id;
}

it("桌面本地还原后连接云端，回执丢失可重试且另一台设备能增量收到原始 ID 和时间", async () => {
  const original = {
    ...input,
    id: "restored-offline",
    status: "done",
    createdAt: "2020-01-01T00:00:00.000Z",
    completedAt: "2020-01-23T00:00:00.000Z",
  };
  expect(tasks.restoreLocalTaskBackups(a.db, "local:device", [original])).toMatchObject({ restored: 1 });
  expect(tasks.listPendingSyncOperations(a.db, "local:device")).toHaveLength(0);
  connectWorkspace(a.db, accountId);
  expect(await a.pending()).toMatchObject([{ taskId: original.id, restoredFromBackup: true }]);
  // Give the other device an existing checkpoint newer than the backed-up task.
  b.create();
  await b.sync();
  expect(await b.checkpoint()).toBeTruthy();
  dropReply = true;
  await expect(a.sync()).rejects.toThrow("响应丢失");
  expect(await a.pending()).toHaveLength(1);
  expect(cloud.rows.get(original.id)).toMatchObject({
    $createdAt: original.createdAt,
    completedAt: original.completedAt,
  });
  const writes = cloud.writes;
  await a.sync();
  expect(await a.pending()).toHaveLength(0);
  expect(cloud.writes).toBe(writes);
  await b.sync();
  expect(b.get(original.id)).toMatchObject(original);
});

async function editFromWeb(id: string, fields: Record<string, unknown>) {
  const initial = { ...input, tags: "", dueDate: "" };
  const request = new NextRequest("http://taskflow.invalid/api/tasks/" + id, {
    method: "PATCH",
    body: JSON.stringify({ ...initial, editBase: { id, ...initial }, ...fields }),
  });
  return PATCH(request, { params: Promise.resolve({ id }) });
}

function cloudRow(id: string, changes: Partial<AppwriteTaskRow> = {}): AppwriteTaskRow {
  return {
    $id: id,
    $createdAt: "2026-01-01T00:00:00.000Z",
    $updatedAt: "2026-01-01T00:00:01.000Z",
    title: "云端任务",
    description: "",
    priority: "medium",
    status: "todo",
    tags: [],
    ...changes,
  };
}

// These tests replay 7,000 events through the real sync routes and SQLite.
const longHistoryTestTimeout = 20_000;

function seedLongTasks() {
  const fixture = longHistoryFixture(1000, 30);
  return Array.from({ length: 7 }, (_, index) => {
    const id = `long-${index}`;
    cloud.rows.set(
      id,
      cloudRow(id, {
        title: fixture.title,
        status: fixture.status,
        evolutionJson: JSON.stringify(restoreTaskEvolution(fixture.evolution!, id)),
      }),
    );
    return id;
  });
}

it("网页拒绝空白标题，历史异常记录与正常任务隔离并可按原 ID 重读", async () => {
  const rejected = await createWebTask(
    new NextRequest("http://taskflow.invalid/api/tasks", {
      method: "POST",
      body: JSON.stringify({ ...input, tags: "", title: "   " }),
    }),
  );
  expect(rejected.status).toBe(400);
  expect(cloud.rows.size).toBe(0);

  const blank = cloudRow("bad-title", { title: "   " });
  const invalid = cloudRow("bad-history", { evolutionJson: "{}" });
  const good = cloudRow("healthy", { $updatedAt: "2026-01-01T00:00:02.000Z" });
  for (const row of [blank, invalid, good]) cloud.rows.set(row.$id, row);
  await expect(a.sync()).rejects.toThrow("2 条云端记录待修复");
  expect(a.get(good.$id)).toMatchObject({ title: good.title });
  expect(a.get(blank.$id)).toBeNull();
  expect(a.get(invalid.$id)).toBeNull();
  expect(await a.checkpoint()).toBe(good.$updatedAt);
  expect(await a.issues()).toEqual([
    { taskId: invalid.$id, reason: "invalid" },
    { taskId: blank.$id, reason: "invalid" },
  ]);
  expect(tasks.readSyncDownloadIssues(a.db, { accountId: "other" })).toEqual([]);

  // Repairs below the incremental watermark still get a dedicated read.
  cloud.rows.set(blank.$id, { ...blank, title: "已核对" });
  cloud.rows.set(invalid.$id, { ...invalid, evolutionJson: null });
  await a.sync();
  expect(replies.map((reply) => reply.retryTask).filter(Boolean)).toEqual([invalid.$id, blank.$id]);
  expect(a.get(blank.$id)?.title).toBe("已核对");
  expect(a.get(invalid.$id)?.title).toBe(invalid.title);
  expect(await a.issues()).toEqual([]);
});

it("旧客户端上传或删除不能静默覆盖网页已保存的内容", async () => {
  const id = await sharedTask();
  expect((await editFromWeb(id, { description: "网页的新备注" })).status).toBe(200);
  const previous = a.get(id);
  const writes = cloud.writes;
  for (const operation of ["upsert", "upsertWithPlan", "delete"]) {
    const response = await POST(
      new NextRequest("http://taskflow.invalid/api/tasks/sync", {
        method: "POST",
        body: JSON.stringify({
          operations: [
            {
              operationId: "older-revision",
              taskId: id,
              accountId,
              operation,
              clientUpdatedAt: "2099-01-01T00:00:00.000Z",
              payload: { ...previous, priority: "high" },
            },
          ],
        }),
      }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "upgrade_required" });
  }
  expect(cloud.writes).toBe(writes);
  expect(cloud.rows.get(id)).toMatchObject({ description: "网页的新备注", priority: "medium", deletedAt: null });
});

it("一次上传中的异常快照不会阻止同一批次的正常操作", async () => {
  const { id } = a.create();
  const [good] = await a.pending();
  const response = await POST(
    new NextRequest("http://taskflow.invalid/api/tasks/sync", {
      method: "POST",
      body: JSON.stringify({
        operations: [
          { ...good, operationId: "invalid-snapshot", taskId: "invalid", operation: "checkedUpsert", payload: {} },
          { ...good, operation: "checkedUpsert" },
        ],
      }),
    }),
  );
  expect(response.status).toBe(200);
  expect((await response.json()).results).toMatchObject([
    { operationId: "invalid-snapshot", status: "error", code: "invalid" },
    { taskId: id, status: "applied" },
  ]);
  expect(cloud.rows.has(id)).toBe(true);
});

it("下载按 JSON 字节切页，完整同步原始响应超过网关限制的七条长历史", { timeout: longHistoryTestTimeout }, async () => {
  const ids = seedLongTasks();
  const total = [...cloud.rows.values()].reduce((bytes, row) => bytes + Buffer.byteLength(row.evolutionJson!), 0);
  expect(total).toBeGreaterThan(4_500_000);
  await a.sync();
  const downloads = replies.filter(({ method }) => method === "GET");
  expect(downloads.length).toBeGreaterThan(1);
  expect(downloads.every(({ bytes }) => bytes <= 3_500_000)).toBe(true);
  for (const id of ids) expect(a.get(id)?.evolution?.events).toHaveLength(1000);
  expect(await a.issues()).toEqual([]);
});

it("单条记录超出字节上限时仍返回后续正常行，旧读端会收到明确的升级提示", async () => {
  const tooLarge = cloudRow("a-too-large", { description: "长".repeat(1_170_000) });
  const good = cloudRow("b-healthy");
  cloud.rows.set(tooLarge.$id, tooLarge);
  cloud.rows.set(good.$id, good);
  const legacy = await GET(new NextRequest("http://taskflow.invalid/api/tasks/sync?delta=1"));
  expect(legacy.status).toBe(400);
  expect((await legacy.json()).message).toContain("更新桌面应用");
  await expect(a.sync()).rejects.toThrow("1 条云端记录待修复");
  expect(a.get(good.$id)?.title).toBe(good.title);
  expect(await a.issues()).toEqual([{ taskId: tooLarge.$id, reason: "too_large" }]);
});

it("上传回执分离超出字节预算的快照，重读后每项冲突仍可核对", { timeout: longHistoryTestTimeout }, async () => {
  const ids = seedLongTasks();
  for (const id of ids) tasks.createLocalTask(a.db, accountId, input, undefined, id);
  await expect(a.sync()).rejects.toThrow("7 项同步冲突");
  const post = replies.find(({ method }) => method === "POST");
  expect(post?.bytes).toBeLessThanOrEqual(3_500_000);
  expect(post?.deferred).toBeGreaterThan(0);
  expect(replies.filter(({ retryTask }) => retryTask)).toHaveLength(post!.deferred);
  const local = await a.conflicts();
  expect(local).toHaveLength(ids.length);
  expect(local.every(({ remote }) => remote.evolution?.events.length === 1000)).toBe(true);
  expect(cloud.writes).toBe(0);
});

it("网页旧表单只提交用户改动的字段，不撤销已同步的桌面修改", async () => {
  const id = await sharedTask();
  a.edit(id, { description: "桌面会议纪要", plannedDate: "", tags: ["新标签"] });
  await a.sync();
  const result = await editFromWeb(id, { priority: "high", dueDate: "2026-02-15" });
  expect(result.status).toBe(200);
  await a.sync();
  expect(a.get(id)).toMatchObject({
    description: "桌面会议纪要",
    priority: "high",
    plannedDate: undefined,
    dueDate: "2026-02-15",
    tags: ["新标签"],
  });
});

it("网页和桌面编辑相同字段返回 409，错误任务的基准也不能覆盖云端", async () => {
  const id = await sharedTask();
  a.edit(id, { description: "桌面会议纪要" });
  await a.sync();
  const writes = cloud.writes;
  const conflict = await editFromWeb(id, { description: "旧网页记录" });
  expect(conflict.status).toBe(409);
  expect((await conflict.json()).message).toContain("说明");
  const mismatch = await editFromWeb(id, { editBase: { ...input, tags: "", id: "another" } });
  expect(mismatch.status).toBe(409);
  expect(cloud.writes).toBe(writes);
  expect(cloud.rows.get(id)?.description).toBe("桌面会议纪要");
});

it("两个 SQLite 工作区通过实际同步路由合并不同字段，回放丢失的响应不会重复写入", async () => {
  const id = await sharedTask();
  a.edit(id, { description: "重要会议记录", plannedDate: "" });
  b.edit(id, { priority: "high", tags: ["加急"] });
  await b.sync();
  dropReply = true;
  await expect(a.sync()).rejects.toThrow("响应丢失");
  expect(await a.pending()).toHaveLength(1);
  const writes = cloud.writes;
  await a.sync();
  expect(cloud.writes).toBe(writes);
  await b.sync();
  expect(a.get(id)).toMatchObject({
    description: "重要会议记录",
    priority: "high",
    tags: ["加急"],
    plannedDate: undefined,
  });
  expect(b.get(id)).toEqual(a.get(id));
  expect(await a.pending()).toHaveLength(0);
});

it("同字段并发修改保留本地队列和云端内容，确认本地后两端收敛", async () => {
  const id = await sharedTask();
  a.edit(id, { description: "本地记录" });
  b.edit(id, { description: "云端记录" });
  await b.sync();
  await expect(a.sync()).rejects.toThrow("同步冲突");
  const [conflict] = await a.conflicts();
  expect(conflict.local.description).toBe("本地记录");
  expect(conflict.remote.description).toBe("云端记录");
  await resolveTaskSyncConflict(
    accountId,
    conflict,
    { resolutionId: crypto.randomUUID(), copyTaskId: crypto.randomUUID() },
    "use_local",
    true,
  );
  await a.sync();
  await b.sync();
  expect(b.get(id)?.description).toBe("本地记录");
  expect(conflicts.readSyncHistory(a.db, { accountId })).toHaveLength(2);
});

it("回执丢失后撤销一次修改，不把本机明确清空的字段当成从未编辑", async () => {
  const id = await sharedTask();
  a.edit(id, { description: "稍后撤销", plannedDate: "" });
  dropReply = true;
  await expect(a.sync()).rejects.toThrow("响应丢失");
  a.edit(id, { description: "", plannedDate: input.plannedDate });
  a.edit(id, { priority: "high" });
  await expect(a.sync()).rejects.toThrow("同步冲突");
  const [conflict] = await a.conflicts();
  expect(conflict.local).toMatchObject({ description: "", priority: "high", plannedDate: input.plannedDate });
  expect(conflict.remote).toMatchObject({ description: "稍后撤销", priority: "medium" });
  expect(cloud.rows.get(id)?.description).toBe("稍后撤销");
  await resolveTaskSyncConflict(
    accountId,
    conflict,
    { resolutionId: crypto.randomUUID(), copyTaskId: crypto.randomUUID() },
    "use_local",
    true,
  );
  await a.sync();
  await b.sync();
  expect(b.get(id)).toMatchObject({ description: "", priority: "high", plannedDate: input.plannedDate });
});

it("编辑后离线删除，服务端已提交但响应丢失时能安全重试", async () => {
  const id = await sharedTask();
  a.edit(id, { description: "删除前最后的说明", plannedDate: "" });
  tasks.deleteLocalTask(a.db, accountId, id);
  dropReply = true;
  await expect(a.sync()).rejects.toThrow("响应丢失");
  const writes = cloud.writes;
  await a.sync();
  await b.sync();
  expect(cloud.writes).toBe(writes);
  expect(cloud.rows.get(id)?.description).toBe("删除前最后的说明");
  expect(cloud.rows.get(id)?.plannedDate).toBeNull();
  expect(b.get(id)).toBeNull();
  expect(await a.pending()).toHaveLength(0);
});

function transferOnA(workspaceId: string) {
  const { id } = tasks.createLocalTask(a.db, workspaceId, input) as Task;
  tasks.executeLocalTaskEvolution(a.db, workspaceId, id, {
    operationId: "branch",
    expectedRevision: 0,
    action: { type: "create_branch", title: "方案", question: "如何验证？" },
  });
  const targetTaskId = crypto.randomUUID();
  tasks.transferLocalTaskBranch(a.db, workspaceId, id, {
    operationId: "transfer",
    expectedRevision: 1,
    action: {
      type: "transfer_branch",
      branchId: "branch",
      targetTaskId,
      goal: { objective: "独立验证", successCriteria: "完成验证" },
      reason: "单独推进",
    },
  });
  return { id, targetTaskId };
}

it("转出新任务后继续离线编辑，首次同步只创建一次后继并保留后续修改", async () => {
  const { targetTaskId } = transferOnA(accountId);
  a.edit(targetTaskId, { description: "转出后补充" });
  await a.sync();
  await b.sync();
  expect(cloud.rows.size).toBe(2);
  expect(b.get(targetTaskId)?.description).toBe("转出后补充");
  expect(await a.pending()).toHaveLength(0);
});

it("转出后继由父任务先创建，两台设备编辑不同字段后仍能合并并确认", async () => {
  const { id, targetTaskId } = transferOnA(accountId);
  // The parent is already committed, but this device hasn't received the result.
  const parent = (await a.pending()).find((operation) => operation.taskId === id);
  const response = await POST(
    new NextRequest("http://taskflow.invalid/api/tasks/sync", {
      method: "POST",
      body: JSON.stringify({ operations: [{ ...parent, operation: "checkedUpsert" }] }),
    }),
  );
  expect((await response.json()).results[0].status).toBe("applied");
  await b.sync();
  b.edit(targetTaskId, { priority: "high" });
  await b.sync();
  a.edit(targetTaskId, { description: "离线补充" });
  await a.sync();
  expect(a.get(targetTaskId)).toMatchObject({ description: "离线补充", priority: "high" });
  expect(await a.conflicts()).toHaveLength(0);
  expect(await a.pending()).toHaveLength(0);
});

it.each(["source", "target"])("游客转出分支后删除 %s，连接账户仍能同步转出关系和删除", async (deleted) => {
  const guest = "local:device";
  const { id, targetTaskId } = transferOnA(guest);
  const removed = deleted === "source" ? id : targetTaskId;
  const remaining = removed === id ? targetTaskId : id;
  tasks.deleteLocalTask(a.db, guest, removed);
  const unrelated = tasks.createLocalTask(a.db, guest, input) as Task;
  tasks.deleteLocalTask(a.db, guest, unrelated.id);
  connectWorkspace(a.db, accountId);
  await a.sync();
  await b.sync();
  expect(cloud.rows.get(removed)?.deletedAt).toBeTruthy();
  expect(cloud.rows.has(unrelated.id)).toBe(false);
  expect(b.get(remaining)).not.toBeNull();
  expect(b.get(removed)).toBeNull();
  expect(await a.pending()).toHaveLength(0);
});

it("跨 100 行分页失败不推进进度，重试后增量只返回边界和新变更", async () => {
  const ids = Array.from({ length: 105 }, () => a.create().id);
  await a.sync();
  cloud.failNextPage = true;
  await expect(b.sync()).rejects.toThrow();
  expect(await b.checkpoint()).toBeNull();
  expect(b.get(ids[0])).toBeNull();
  await b.sync();
  expect(cloud.scans.slice(-5)).toEqual([24, 24, 24, 24, 9]);
  a.edit(ids[0], { description: "增量" });
  await a.sync();
  await b.sync();
  expect(cloud.scans.at(-1)).toBe(2);
  expect(b.get(ids[0])?.description).toBe("增量");
});

it("云端会话已切换时不向原账户导入变更或推进进度", async () => {
  const id = await sharedTask();
  const since = await b.checkpoint();
  a.edit(id, { description: "另一个会话的变更" });
  await a.sync();
  cloud.user = "other";
  await expect(b.sync()).rejects.toThrow("账户");
  expect(b.get(id)?.description).toBe("");
  expect(await b.checkpoint()).toBe(since);
});
