const assert = require("node:assert/strict");
const { test } = require("node:test");
const Database = require("better-sqlite3-multiple-ciphers");
const { initializeTaskTables } = require("./task-tables.cjs");
const { saveAssistantTask, searchAssistantTasks } = require("./assistant-task.cjs");
const { connectWorkspace } = require("./workspace.cjs");
const {
  acknowledgeSyncOperations,
  createLocalTask,
  deleteLocalTask,
  getLocalTask,
  listPendingSyncOperations,
  listLocalTasks,
  updateLocalTask,
  upsertLocalTasks,
} = require("./local-tasks.cjs");

function createDatabase() {
  const database = new Database(":memory:");
  initializeTaskTables(database);
  return database;
}

const taskInput = { title: "初稿", description: "", status: "todo", priority: "medium", tags: [] };

test("旧工作区升级保留待上传版本，不把离线修改当成云端基准", () => {
  const db = createDatabase();
  try {
    const base = {
      ...taskInput,
      id: "before-upgrade",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
    upsertLocalTasks(db, "account", [base]);
    updateLocalTask(db, "account", base.id, { ...taskInput, description: "升级前的离线修改" });
    const [original] = listPendingSyncOperations(db, "account");
    // Recreate the previous table layout only on this in-memory fixture.
    db.exec(
      "ALTER TABLE tasks DROP COLUMN sync_base_json; ALTER TABLE sync_queue DROP COLUMN touched_fields_json; DROP TABLE sync_checkpoints; DROP TABLE sync_history;",
    );
    initializeTaskTables(db);
    initializeTaskTables(db);
    const [queued] = listPendingSyncOperations(db, "account");
    assert.equal(queued.operationId, original.operationId);
    assert.equal(queued.base, undefined);
    assert.equal(queued.baseUpdatedAt, base.updatedAt);
    assert.equal(queued.payload.description, "升级前的离线修改");
    upsertLocalTasks(db, "account", [{ ...base, description: "新云端版本", updatedAt: "2026-01-03T00:00:00.000Z" }]);
    assert.equal(getLocalTask(db, "account", base.id).description, "升级前的离线修改");
  } finally {
    db.close();
  }
});

test("助手离线搜索仅查看当前工作区的未删除任务，支持标题、描述、标签和字面符号", () => {
  const db = createDatabase();
  try {
    const accountId = "account-a";
    connectWorkspace(db, accountId);
    const added = [
      { title: "周会清单" },
      { title: "审核", description: "周会" },
      { title: "已完成", tags: ["ÉCOLE-周会%_"], status: "done" },
    ].map((fields) => createLocalTask(db, accountId, { ...taskInput, ...fields }));
    const deleted = createLocalTask(db, accountId, { ...taskInput, title: "周会回顾" });
    deleteLocalTask(db, accountId, deleted.id);
    createLocalTask(db, "account-b", { ...taskInput, title: "其他人的周会" });
    const queued = db.prepare("SELECT COUNT(*) AS n FROM sync_queue").get().n;
    const search = (query, page = 1) => searchAssistantTasks(db, { accountId, query, page });
    assert.deepEqual(
      search("周会")
        .tasks.map((task) => task.id)
        .sort(),
      added.map((task) => task.id).sort(),
    );
    const [tagged] = search("  école-周会%_ ").tasks;
    assert.deepEqual(tagged, {
      id: added[2].id,
      title: "已完成",
      priority: "medium",
      status: "done",
      dueDate: undefined,
    });
    assert.deepEqual(search("没有匹配"), { tasks: [], total: 0, page: 1, hasNext: false });
    assert.throws(() => search("  "));
    assert.throws(() => search("会".repeat(201)));
    assert.throws(() => search("周会", 0));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sync_queue").get().n, queued);
    connectWorkspace(db, "account-b");
    assert.throws(() => search("周会"), /工作区/);
  } finally {
    db.close();
  }
});

test("助手搜索按更新时间稳定分页，超出范围返回最后一页", () => {
  const db = createDatabase();
  try {
    const accountId = "local:device";
    const tasks = Array.from({ length: 11 }, (_, i) => ({
      ...taskInput,
      id: "task-" + String(i).padStart(2, "0"),
      createdAt: "2026-12-03T00:00:00Z",
      updatedAt: new Date(Date.UTC(2026, 11, 3, i)).toISOString(),
    }));
    upsertLocalTasks(db, accountId, tasks);
    const search = (page) => searchAssistantTasks(db, { accountId, page, query: "初稿" });
    const first = search(1);
    assert.equal(first.total, 11);
    assert.equal(first.hasNext, true);
    assert.deepEqual(
      first.tasks.map((task) => task.id),
      tasks
        .slice(1)
        .reverse()
        .map((task) => task.id),
    );
    const last = search(2);
    assert.equal(last.page, 2);
    assert.equal(last.hasNext, false);
    assert.deepEqual(
      last.tasks.map((task) => task.id),
      ["task-00"],
    );
    assert.deepEqual(search(20), last);
  } finally {
    db.close();
  }
});

test("桌面助手重复确认只创建和入队一次，编辑、删除和切换账号后安全回放", () => {
  const db = createDatabase();
  try {
    connectWorkspace(db, "account-a");
    const values = { title: "核对报告", description: "", priority: "high", status: "todo", dueDate: "2026-12-04" };
    const input = { accountId: "account-a", key: "e51466dc-af70-4ac1-933a-1402eac13e77", values };
    const { id } = saveAssistantTask(db, input);
    assert.ok(id);
    assert.deepEqual(saveAssistantTask(db, input), { id });
    assert.equal(db.prepare("SELECT count(*) AS count FROM sync_queue").get().count, 1);
    assert.equal(getLocalTask(db, "account-a", id).dueDate, "2026-12-04");
    updateLocalTask(db, "account-a", id, { ...values, title: "已修改" });
    assert.equal(saveAssistantTask(db, input).taskId, id);
    deleteLocalTask(db, "account-a", id);
    assert.equal(saveAssistantTask(db, input).status, 409);
    assert.equal(listLocalTasks(db, "account-a").length, 0);
    connectWorkspace(db, "account-b");
    assert.equal(saveAssistantTask(db, input).status, 403);
    assert.equal(
      saveAssistantTask(db, { ...input, accountId: "account-b", values: { ...values, dueDate: "2026-02-31" } }).status,
      400,
    );
    assert.equal(listLocalTasks(db, "account-b").length, 0);
    const other = saveAssistantTask(db, { ...input, accountId: "account-b" });
    assert.ok(other.id && other.id !== id);
  } finally {
    db.close();
  }
});

test("计划执行日可独立保存和清空，旧客户端的普通更新保留计划", () => {
  const db = createDatabase();
  try {
    const dueDate = "2026-12-04",
      plannedDate = "2026-12-01";
    const task = createLocalTask(db, "account", { ...taskInput, dueDate, plannedDate });
    updateLocalTask(db, "account", task.id, { ...taskInput, dueDate });
    assert.equal(getLocalTask(db, "account", task.id).plannedDate, plannedDate);
    updateLocalTask(db, "account", task.id, { ...taskInput, dueDate, plannedDate: "" });
    updateLocalTask(db, "account", task.id, { ...taskInput, dueDate, description: "另一次普通编辑" });
    assert.equal(getLocalTask(db, "account", task.id).dueDate, dueDate);
    assert.equal(getLocalTask(db, "account", task.id).plannedDate, undefined);
    assert.equal(listPendingSyncOperations(db, "account").at(-1).payload.plannedDate, "");
  } finally {
    db.close();
  }
});

test("远程删除隐藏本地任务，重复导入幂等；未确认的较新编辑不被覆盖", () => {
  const database = createDatabase();
  try {
    const task = {
      ...taskInput,
      id: "deleted-remote",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    upsertLocalTasks(database, "account", [task]);
    const deleted = {
      ...task,
      updatedAt: "2026-02-01T00:00:00Z",
      syncClientUpdatedAt: "2026-02-01T00:00:00Z",
      deletedAt: "2026-02-01T00:00:00Z",
    };
    upsertLocalTasks(database, "account", [deleted, deleted]);
    assert.equal(getLocalTask(database, "account", task.id), null);
    upsertLocalTasks(database, "account", [{ ...task, updatedAt: "2026-03-01T00:00:00Z" }]);
    updateLocalTask(database, "account", task.id, { ...taskInput, title: "尚未确认的新编辑" });
    upsertLocalTasks(database, "account", [deleted]);
    assert.equal(getLocalTask(database, "account", task.id).title, "尚未确认的新编辑");
    assert.equal(listPendingSyncOperations(database, "account").length, 1);
  } finally {
    database.close();
  }
});

test("本地工作区无需登录且不排队上传，主动连接后归属云端，暂停后仍可编辑", () => {
  const { getWorkspace, connectWorkspace, pauseWorkspace, LOCAL_WORKSPACE } = require("./workspace.cjs");
  const database = createDatabase();
  try {
    assert.equal(getWorkspace(database).accountId, LOCAL_WORKSPACE);
    const local = createLocalTask(database, LOCAL_WORKSPACE, taskInput);
    assert.equal(listPendingSyncOperations(database, LOCAL_WORKSPACE).length, 0);
    assert.equal(getLocalTask(database, LOCAL_WORKSPACE, local.id).title, "初稿");
    connectWorkspace(database, "account-a");
    assert.equal(getLocalTask(database, "account-a", local.id).title, "初稿");
    assert.equal(listPendingSyncOperations(database, "account-a").length, 1);
    pauseWorkspace(database);
    assert.deepEqual(getWorkspace(database), { accountId: "account-a", syncEnabled: false });
    updateLocalTask(database, "account-a", local.id, { ...taskInput, title: "退出后修改" });
    assert.equal(getLocalTask(database, "account-a", local.id).title, "退出后修改");
    connectWorkspace(database, "account-b");
    assert.equal(listLocalTasks(database, "account-b").length, 0);
    assert.equal(getLocalTask(database, "account-a", local.id).title, "退出后修改");
  } finally {
    database.close();
  }
});

test("同一任务离线多次修改只回放最新快照，确认后清理旧操作", () => {
  const database = createDatabase();
  try {
    const task = createLocalTask(database, "account", taskInput);
    const edited = updateLocalTask(database, "account", task.id, { ...taskInput, title: "终稿" });
    assert.ok(Date.parse(edited.updatedAt) > Date.parse(task.updatedAt));

    const pending = listPendingSyncOperations(database, "account");
    assert.equal(pending.length, 1);
    assert.equal(pending[0].payload.title, "终稿");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM sync_queue").get().total, 1);

    acknowledgeSyncOperations(database, "account", [{ operationId: pending[0].operationId }]);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM sync_queue").get().total, 0);
    assert.equal(getLocalTask(database, "account", task.id).title, "终稿");
  } finally {
    database.close();
  }
});

test("回放期间新增编辑不会被旧操作的确认或远端导入覆盖", () => {
  const database = createDatabase();
  try {
    const task = createLocalTask(database, "account", taskInput);
    const inFlight = listPendingSyncOperations(database, "account")[0];
    updateLocalTask(database, "account", task.id, { ...taskInput, title: "稍后编辑" });

    acknowledgeSyncOperations(database, "account", [{ operationId: inFlight.operationId }]);
    upsertLocalTasks(database, "account", [{ ...task, title: "旧服务端响应", updatedAt: "2099-01-01T00:00:00.000Z" }]);

    assert.equal(getLocalTask(database, "account", task.id).title, "稍后编辑");
    assert.equal(listPendingSyncOperations(database, "account").length, 1);
  } finally {
    database.close();
  }
});

test("离线创建后删除仅回放删除，远端旧快照不能复活待删除任务", () => {
  const database = createDatabase();
  try {
    const task = createLocalTask(database, "account", taskInput);
    deleteLocalTask(database, "account", task.id);
    upsertLocalTasks(database, "account", [{ ...task, updatedAt: "2099-01-01T00:00:00.000Z" }]);

    const pending = listPendingSyncOperations(database, "account");
    assert.equal(pending.length, 1);
    assert.equal(pending[0].operation, "delete");
    assert.equal(getLocalTask(database, "account", task.id), null);
  } finally {
    database.close();
  }
});
