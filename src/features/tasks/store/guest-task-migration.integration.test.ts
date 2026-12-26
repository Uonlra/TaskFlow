import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SyncAppwrite } from "../../../../test/fixtures/sync-appwrite";
import { GET as listTasks } from "@/app/api/tasks/route";
import { POST as migrateTask } from "@/app/api/tasks/guest-migration/route";
import { POST as restoreTask } from "@/app/api/tasks/restore/route";
import { createTaskExportPayload, parseTaskImportPayload, parseTaskRestorePayload } from "../utils/task-transfer";
import { GUEST_TASKS_STORAGE_KEY, readGuestTasks, useTaskStore } from "./task-store";

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/appwrite/env", () => ({
  hasAppwriteAuthEnv: true,
  hasAppwriteDatabaseEnv: true,
  hasAppwritePublicEnv: true,
  appwriteProjectId: "guest-migration-test",
  appwriteDatabaseId: "db",
  appwriteTasksTableId: "tasks",
  appwriteEndpoint: "https://appwrite.invalid",
  appwriteApiKey: "test-rows-write",
}));
vi.mock("@/shared/lib/appwrite/session", () => ({ getAppwriteSessionSecret: async () => "test-session" }));

const input = {
  title: "整理会议纪要",
  description: "访客草稿",
  status: "done" as const,
  priority: "high" as const,
  tags: "工作，记录",
  dueDate: "2026-12-21",
  plannedDate: "2026-12-20",
};
let cloud: SyncAppwrite;
let loseReply: boolean;
const local = new Map<string, string>();

beforeEach(() => {
  cloud = new SyncAppwrite();
  loseReply = false;
  local.clear();
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => local.set(key, value),
      removeItem: (key: string) => local.delete(key),
    },
  });
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, "http://taskflow.invalid");
    if (url.hostname === "appwrite.invalid") return cloud.respond(url, init);
    const request = new NextRequest(url, { ...init, signal: init.signal ?? undefined });
    if (url.pathname === "/api/tasks" && request.method === "GET") return listTasks(request);
    let response: Response;
    if (url.pathname === "/api/tasks/guest-migration") response = await migrateTask(request);
    else if (url.pathname === "/api/tasks/restore") response = await restoreTask(request);
    else throw new Error("Unexpected request: " + url.pathname);
    if (loseReply) {
      loseReply = false;
      throw new Error("云端已写入，回执丢失");
    }
    return response;
  });
});

afterEach(() => {
  useTaskStore.getState().clearTasks();
  vi.unstubAllGlobals();
});

const backupTask = {
  ...input,
  id: "original-task",
  tags: ["工作", "记录"],
  createdAt: "2021-02-01T00:00:00.000Z",
  completedAt: "2021-02-02T00:00:00.000Z",
};

it("从同一备份导入副本时生成新任务 ID 和新的创建、完成时间", async () => {
  const [copy] = parseTaskImportPayload(createTaskExportPayload([backupTask]));
  const id = await useTaskStore.getState().createTaskAsync(copy);
  const [saved] = readGuestTasks();
  expect(saved.id).toBe(id);
  expect(saved.id).not.toBe(backupTask.id);
  expect(saved.createdAt).not.toBe(backupTask.createdAt);
  expect(saved.completedAt).toBe(saved.createdAt);
});

it("访客还原原始任务，随后迁移回执丢失也可保留原 ID 和时间重试", async () => {
  const store = useTaskStore.getState();
  const file = JSON.parse(JSON.stringify(createTaskExportPayload([backupTask])));
  const backups = parseTaskRestorePayload(file);
  await expect(store.restoreBackups(backups)).resolves.toEqual({ restored: 1, unchanged: 0, conflict: 0 });
  await expect(store.restoreBackups(backups)).resolves.toEqual({ restored: 0, unchanged: 1, conflict: 0 });
  expect(readGuestTasks()).toHaveLength(1);
  expect(readGuestTasks()[0]).toMatchObject(backupTask);

  loseReply = true;
  await store.syncTasks(cloud.user);
  expect(readGuestTasks()).toHaveLength(1);
  expect(cloud.rows.size).toBe(1);
  expect(cloud.writes).toBe(1);
  expect(cloud.rows.get(backupTask.id)).toMatchObject({
    $id: backupTask.id,
    $createdAt: backupTask.createdAt,
    completedAt: backupTask.completedAt,
  });
  await store.syncTasks(cloud.user);
  expect(readGuestTasks()).toHaveLength(0);
  expect(cloud.writes).toBe(1);
  expect(useTaskStore.getState().tasks[0]).toMatchObject(backupTask);
});

it("云端还原匹配的删除记录，遇到不同内容和其他账户的同 ID 时保留原数据", async () => {
  const store = useTaskStore.getState();
  await expect(store.restoreBackups([backupTask], "stale-account")).rejects.toMatchObject({ status: 403 });
  expect(cloud.writes).toBe(0);
  await expect(store.restoreBackups([backupTask], cloud.user)).resolves.toMatchObject({ restored: 1 });
  const row = cloud.rows.get(backupTask.id)!;
  expect(row.$updatedAt).not.toBe(backupTask.createdAt);
  cloud.rows.set(backupTask.id, { ...row, deletedAt: "2026-01-01T00:00:01.000Z" });
  await expect(store.restoreBackups([backupTask], cloud.user)).resolves.toMatchObject({ restored: 1 });
  expect(cloud.rows.get(backupTask.id)).toMatchObject({
    $createdAt: backupTask.createdAt,
    completedAt: backupTask.completedAt,
    deletedAt: null,
  });
  const writes = cloud.writes;
  await expect(store.restoreBackups([{ ...backupTask, title: "旧内容" }], cloud.user)).resolves.toMatchObject({
    conflict: 1,
  });
  cloud.user = "other-account";
  await expect(store.restoreBackups([backupTask], cloud.user)).resolves.toMatchObject({ conflict: 1 });
  expect(cloud.writes).toBe(writes);
  expect(cloud.rows.get(backupTask.id)?.title).toBe(backupTask.title);
});

it("云端已保存但回执丢失，重试只确认已有任务并清理同一份访客记录", async () => {
  const store = useTaskStore.getState();
  const id = await store.createTaskAsync(input);
  loseReply = true;
  await store.syncTasks(cloud.user);
  expect(useTaskStore.getState().error).toBe("云端已写入，回执丢失");
  expect(readGuestTasks().map((task) => task.id)).toEqual([id]);
  expect(cloud.rows.size).toBe(1);
  const [cloudTaskId] = cloud.rows.keys();

  store.clearTasks();
  await store.syncTasks(cloud.user);
  expect(useTaskStore.getState().error).toBeNull();
  expect(cloud.rows.size).toBe(1);
  expect(cloud.writes).toBe(1);
  expect(useTaskStore.getState().tasks[0]).toMatchObject({
    id: cloudTaskId,
    title: input.title,
    status: "done",
    tags: ["工作", "记录"],
    dueDate: input.dueDate,
    plannedDate: input.plannedDate,
  });
  expect(local.has(GUEST_TASKS_STORAGE_KEY)).toBe(false);
});

function migrate(guestTaskId: string, accountId = cloud.user) {
  return migrateTask(
    new NextRequest("http://taskflow.invalid/api/tasks/guest-migration", {
      method: "POST",
      body: JSON.stringify({ accountId, guestTaskId, task: input }),
    }),
  );
}

it("并发重试只有一次写入，同一访客编号在不同账号有独立记录", async () => {
  const [first, second] = await Promise.all([migrate("guest-id"), migrate("guest-id")]);
  expect([first.status, second.status].sort()).toEqual([200, 201]);
  const receipt = await first.json();
  expect(await second.json()).toEqual(receipt);
  expect(cloud.writes).toBe(1);

  cloud.user = "other";
  expect((await migrate("guest-id", receipt.accountId)).status).toBe(403);
  expect(cloud.writes).toBe(1);
  const other = await migrate("guest-id");
  expect(other.status).toBe(201);
  expect((await other.json()).taskId).not.toBe(receipt.taskId);
  expect(cloud.writes).toBe(2);
});

it.each(["编辑", "删除"])("回执丢失后云端任务已被%s，重试保留访客记录和云端结果", async (change) => {
  const store = useTaskStore.getState();
  const id = await store.createTaskAsync(input);
  loseReply = true;
  await store.syncTasks(cloud.user);
  const [[remoteId, before]] = cloud.rows.entries();
  const after =
    change === "编辑" ? { ...before, description: "其他设备的编辑" } : { ...before, deletedAt: before.$updatedAt };
  cloud.rows.set(remoteId, after);
  await store.syncTasks(cloud.user);
  expect(useTaskStore.getState().error).toContain("访客任务仍保留");
  expect(readGuestTasks().map((task) => task.id)).toEqual([id]);
  expect(cloud.rows.size).toBe(1);
  expect(cloud.rows.get(remoteId)).toEqual(after);
  expect(cloud.writes).toBe(1);
});

it("回执重放保留任务演进历史", async () => {
  const store = useTaskStore.getState();
  const id = await store.createTaskAsync({ ...input, status: "in_progress" });
  const task = await store.executeEvolution(id, {
    operationId: "guest-progress",
    expectedRevision: 0,
    action: { type: "record_progress", note: "确认会议行动项" },
  });
  loseReply = true;
  await store.syncTasks(cloud.user);
  expect(readGuestTasks()[0].evolution?.revision).toBe(task.evolution?.revision);
  await store.syncTasks(cloud.user);
  expect(useTaskStore.getState().error).toBeNull();
  expect(useTaskStore.getState().tasks[0].evolution?.events.at(-1)?.id).toBe("guest-progress");
  expect(cloud.rows.size).toBe(1);
  expect(readGuestTasks()).toHaveLength(0);
});
