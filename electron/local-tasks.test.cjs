const assert = require("node:assert/strict");
const { test } = require("node:test");
const Database = require("better-sqlite3-multiple-ciphers");
const { initializeTaskTables } = require("./task-tables.cjs");
const {
  acknowledgeSyncOperations,
  applySyncDownload,
  createLocalTask,
  restoreLocalTaskBackups,
  deleteLocalTask,
  getLocalTask,
  listPendingSyncOperations,
  listLocalTasks,
  readSyncCheckpoint,
  readSyncDownloadIssues,
  settleSyncOperations,
  updateLocalTask,
  upsertLocalTasks,
} = require("./local-tasks.cjs");

function createDatabase() {
  const database = new Database(":memory:");
  initializeTaskTables(database);
  return database;
}

const taskInput = { title: "初稿", description: "", status: "todo", priority: "medium", tags: [] };

test("桌面备份还原保留原始字段，跳过冲突，并可恢复匹配的删除记录", () => {
  const db = createDatabase();
  const account = "account";
  const backup = {
    ...taskInput,
    id: "backup-original",
    status: "done",
    createdAt: "2020-01-01T00:00:00.000Z",
    completedAt: "2020-01-05T00:00:00.000Z",
  };
  try {
    assert.throws(() => restoreLocalTaskBackups(db, account, [backup, { ...backup, id: "invalid", createdAt: "" }]));
    assert.equal(getLocalTask(db, account, backup.id), null);
    assert.deepEqual(restoreLocalTaskBackups(db, account, [backup]), { restored: 1, unchanged: 0, conflict: 0 });
    assert.deepEqual(restoreLocalTaskBackups(db, account, [backup]), { restored: 0, unchanged: 1, conflict: 0 });
    assert.deepEqual(restoreLocalTaskBackups(db, "other", [backup]), { restored: 0, unchanged: 0, conflict: 1 });
    assert.deepEqual(restoreLocalTaskBackups(db, account, [{ ...backup, title: "旧标题" }]), {
      restored: 0,
      unchanged: 0,
      conflict: 1,
    });
    deleteLocalTask(db, account, backup.id);
    assert.equal(getLocalTask(db, account, backup.id), null);
    assert.deepEqual(restoreLocalTaskBackups(db, account, [backup]), { restored: 1, unchanged: 0, conflict: 0 });
    const stored = getLocalTask(db, account, backup.id);
    assert.equal(stored.title, backup.title);
    assert.equal(stored.createdAt, backup.createdAt);
    assert.equal(stored.completedAt, backup.completedAt);
    const [op] = listPendingSyncOperations(db, account);
    assert.equal(op.restoredFromBackup, true);
    assert.deepEqual(op.payload, JSON.parse(JSON.stringify(stored)));
  } finally {
    db.close();
  }
});

test("旧上传回执不会清除随后出现的还原操作，已验证的还原回执允许继续同步后续编辑", () => {
  const db = createDatabase();
  const account = "account";
  try {
    const original = createLocalTask(db, account, { ...taskInput, status: "done" });
    const [create] = listPendingSyncOperations(db, account);
    deleteLocalTask(db, account, original.id);
    restoreLocalTaskBackups(db, account, [original]);
    settleSyncOperations(db, account, [{ operationId: create.operationId, submitted: create.payload }], [original]);

    const [restore] = listPendingSyncOperations(db, account);
    assert.equal(restore.restoredFromBackup, true);
    updateLocalTask(db, account, original.id, { ...original, description: "还原上传期间的编辑" });
    settleSyncOperations(
      db,
      account,
      [
        {
          operationId: restore.operationId,
          submitted: restore.payload,
          restoredFromBackup: true,
        },
      ],
      [original],
    );

    const [edit] = listPendingSyncOperations(db, account);
    assert.equal(edit.restoredFromBackup, undefined);
    assert.equal(edit.payload.description, "还原上传期间的编辑");
  } finally {
    db.close();
  }
});

test("同步导入、异常隔离和增量水位在同一事务中提交", () => {
  const db = createDatabase();
  const accountId = "account";
  const now = "2026-01-02T00:00:00.000Z";
  const task = { ...taskInput, id: "healthy", createdAt: now, updatedAt: now };
  const issue = { taskId: "unreadable", reason: "invalid" };
  try {
    assert.throws(
      () =>
        applySyncDownload(db, {
          accountId,
          tasks: [task],
          watermark: now,
          issues: [issue, { taskId: "invalid", reason: "unknown" }],
        }),
      /同步异常记录/,
    );
    assert.equal(readSyncCheckpoint(db, accountId), null);
    assert.equal(getLocalTask(db, accountId, task.id), null);
    assert.deepEqual(readSyncDownloadIssues(db, { accountId }), []);

    assert.equal(applySyncDownload(db, { accountId, tasks: [task], watermark: now, issues: [issue] }), 1);
    initializeTaskTables(db);
    assert.deepEqual(readSyncDownloadIssues(db, { accountId }), [issue]);
    assert.deepEqual(readSyncDownloadIssues(db, { accountId: "other" }), []);
    assert.equal(readSyncCheckpoint(db, accountId), now);
    assert.equal(
      applySyncDownload(db, {
        accountId,
        tasks: [{ ...task, id: issue.taskId, title: "已核对" }],
        issues: [],
      }),
      0,
    );
    assert.equal(getLocalTask(db, accountId, issue.taskId).title, "已核对");
    assert.equal(readSyncCheckpoint(db, accountId), now);
  } finally {
    db.close();
  }
});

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
      "ALTER TABLE tasks DROP COLUMN sync_base_json; ALTER TABLE sync_queue DROP COLUMN touched_fields_json; DROP TABLE sync_checkpoints; DROP TABLE sync_history; DROP TABLE sync_download_issues;",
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
