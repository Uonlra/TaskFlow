const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { rmSync } = require("node:fs");
const Database = require("better-sqlite3-multiple-ciphers");
const { initializeTaskTables } = require("./task-tables.cjs");
const { executeTaskEvolution } = require("./generated/task-evolution.cjs");
const {
  upsertLocalTasks,
  updateLocalTask,
  readSyncCheckpoint,
  settleSyncOperations,
  createLocalTask,
  restoreLocalTaskBackups,
  deleteLocalTask,
  executeLocalTaskEvolution,
  transferLocalTaskBranch,
  getLocalTask,
  listLocalTasks,
  listPendingSyncOperations,
  recordSyncOperationFailures,
} = require("./local-tasks.cjs");
const {
  readSyncHistory,
  restoreSyncHistory,
  readSyncConflicts,
  resolveSyncConflict,
  readSyncResolution,
  refreshSyncConflict,
} = require("./sync-conflicts.cjs");
function open(path = ":memory:") {
  const db = new Database(path);
  initializeTaskTables(db);
  return db;
}

test("备份的同 ID 云端冲突支持保留副本，并清除原任务的还原标记", () => {
  const db = open();
  try {
    const original = {
      id: "backup-task",
      title: "备份中的任务",
      description: "",
      status: "done",
      priority: "medium",
      tags: [],
      createdAt: "2020-01-01T00:00:00.000Z",
      completedAt: "2020-01-02T00:00:00.000Z",
    };
    restoreLocalTaskBackups(db, "account", [original]);
    const local = getLocalTask(db, "account", original.id);
    const [pending] = listPendingSyncOperations(db, "account");
    const remote = { ...original, title: "既有云端任务", updatedAt: "2026-01-01T00:00:00.000Z" };
    recordSyncOperationFailures(db, "account", [{ operationId: pending.operationId, code: "conflict", remote }]);
    assert.equal(readSyncConflicts(db, "account")[0].restoredFromBackup, true);
    const input = resolution({ local, pending, remote }, { mode: "use_local", discardConfirmed: true });
    assert.throws(() => resolveSyncConflict(db, input), /请保留本地副本或采用云端版本/);
    const result = resolveSyncConflict(db, { ...input, mode: "keep_both" });
    assert.equal(getLocalTask(db, "account", original.id).title, remote.title);
    assert.equal(getLocalTask(db, "account", result.copyTaskId).title, original.title);
    updateLocalTask(db, "account", original.id, { ...remote, description: "后续编辑" });
    assert.equal(
      listPendingSyncOperations(db, "account").find((op) => op.taskId === original.id).restoredFromBackup,
      undefined,
    );
  } finally {
    db.close();
  }
});

test("ordinary conflict keeps both snapshots, allows local retry, and restores an account-scoped copy", () => {
  const db = open();
  try {
    const base = {
      id: "task",
      title: "会议",
      description: "",
      status: "todo",
      priority: "medium",
      tags: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    upsertLocalTasks(db, "account", [base], base.updatedAt);
    const local = updateLocalTask(db, "account", base.id, { ...base, description: "重要会议记录" });
    const [pending] = listPendingSyncOperations(db, "account");
    assert.deepEqual(pending.base, base);
    const remote = { ...base, description: "网页记录", updatedAt: "2026-01-02T00:00:00.000Z" };
    recordSyncOperationFailures(db, "account", [{ operationId: pending.operationId, code: "conflict", remote }]);
    upsertLocalTasks(db, "account", [remote], remote.updatedAt);
    assert.equal(getLocalTask(db, "account", base.id).description, local.description);
    const input = resolution({ local, pending, remote }, { mode: "use_local" });
    assert.throws(() => resolveSyncConflict(db, input), /请确认/);
    resolveSyncConflict(db, { ...input, discardConfirmed: true });
    const [retry] = listPendingSyncOperations(db, "account");
    assert.equal(retry.baseUpdatedAt, remote.updatedAt);
    assert.equal(retry.payload.description, local.description);
    const history = readSyncHistory(db, { accountId: "account" });
    assert.equal(history.length, 2);
    assert.equal(readSyncHistory(db, { accountId: "other" }).length, 0);
    const id = history.find((entry) => entry.source === "cloud").id;
    assert.throws(() => restoreSyncHistory(db, { accountId: "other", id }));
    const copy = restoreSyncHistory(db, { accountId: "account", id });
    assert.notEqual(copy.id, base.id);
    assert.equal(copy.description, remote.description);
    assert.equal(getLocalTask(db, "account", base.id).description, local.description);
  } finally {
    db.close();
  }
});
test("a new edit during upload keeps its submitted base without adopting unseen merged fields", () => {
  const db = open();
  try {
    const original = createLocalTask(db, "account", { title: "会议", description: "初稿" });
    const [first] = listPendingSyncOperations(db, "account");
    updateLocalTask(db, "account", original.id, { title: "会议", description: "修订" });
    const remote = { ...original, priority: "high", updatedAt: "2026-02-01T00:00:00.000Z" };
    settleSyncOperations(db, "account", [{ operationId: first.operationId, submitted: first.payload }], [remote]);
    const [next] = listPendingSyncOperations(db, "account");
    assert.equal(next.base.description, "初稿");
    assert.equal(next.base.priority, "medium");
    assert.equal(next.baseUpdatedAt, remote.updatedAt);
    assert.equal(next.payload.description, "修订");
  } finally {
    db.close();
  }
});
test("checkpoint and imported rows commit together; server versions override skewed client clocks", () => {
  const db = open();
  try {
    const base = {
      id: "task",
      title: "会议",
      description: "",
      status: "todo",
      priority: "medium",
      tags: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      syncClientUpdatedAt: "2099-01-01T00:00:00.000Z",
    };
    upsertLocalTasks(db, "account", [base], base.updatedAt);
    const remote = {
      ...base,
      title: "网页修改",
      updatedAt: "2026-02-01T00:00:00.000Z",
      syncClientUpdatedAt: undefined,
    };
    assert.throws(() => upsertLocalTasks(db, "account", [remote, {}], remote.updatedAt));
    assert.equal(readSyncCheckpoint(db, "account"), base.updatedAt);
    assert.equal(readSyncCheckpoint(db, "other"), null);
    assert.equal(getLocalTask(db, "account", base.id).title, base.title);
    upsertLocalTasks(db, "account", [remote], remote.updatedAt);
    assert.equal(getLocalTask(db, "account", base.id).title, remote.title);
    for (let i = 0; i < 50; i++) updateLocalTask(db, "account", base.id, { ...remote, description: String(i) });
    assert.equal(db.prepare("SELECT count(*) AS n FROM sync_queue").get().n, 1);
    const [op] = listPendingSyncOperations(db, "account");
    const merged = { ...remote, description: "49", priority: "high", updatedAt: "2026-02-02T00:00:00.000Z" };
    settleSyncOperations(db, "account", [op], [merged]);
    assert.equal(getLocalTask(db, "account", base.id).priority, "high");
    assert.equal(listPendingSyncOperations(db, "account").length, 0);
  } finally {
    db.close();
  }
});
const action = (task, note) => ({
  operationId: randomUUID(),
  expectedRevision: task.evolution?.revision ?? 0,
  action: { type: "record_progress", note },
});
function fixture(db) {
  const base = createLocalTask(db, "account", { title: "知识库", description: "", tags: [], status: "in_progress" });
  const local = executeLocalTaskEvolution(db, "account", base.id, action(base, "本地进展"));
  const remote = executeTaskEvolution(base, action(base, "云端进展"), new Date().toISOString());
  const pending = listPendingSyncOperations(db, "account")[0];
  recordSyncOperationFailures(db, "account", [{ operationId: pending.operationId, code: "conflict", remote }]);
  return { local: JSON.parse(JSON.stringify(local)), remote: JSON.parse(JSON.stringify(remote)), pending };
}
const resolution = (f, overrides = {}) => ({
  accountId: "account",
  taskId: f.local.id,
  operationId: f.pending.operationId,
  resolutionId: randomUUID(),
  copyTaskId: randomUUID(),
  mode: "keep_both",
  discardConfirmed: false,
  expectedRemote: f.remote,
  remote: f.remote,
  ...overrides,
});

test("conflicts and idempotent resolution receipts survive reopen; an independent copy preserves local history", () => {
  const path = join(tmpdir(), `taskflow-conflict-${randomUUID()}.sqlite`);
  let db = open(path);
  try {
    const f = fixture(db);
    const input = resolution(f);
    db.close();
    db = open(path);
    assert.equal(readSyncConflicts(db, "account").length, 1);
    assert.equal(listPendingSyncOperations(db, "account").length, 0);
    const result = resolveSyncConflict(db, input);
    assert.equal(result.copyTaskId, input.copyTaskId);
    const copy = getLocalTask(db, "account", input.copyTaskId);
    assert.deepEqual(
      copy.evolution.events.map((event) => event.command),
      f.local.evolution.events.map((event) => event.command),
    );
    assert.ok(copy.tags.includes("本地副本"));
    assert.deepEqual(getLocalTask(db, "account", f.local.id).evolution, f.remote.evolution);
    db.close();
    db = open(path);
    assert.deepEqual(resolveSyncConflict(db, input), result);
    assert.deepEqual(readSyncResolution(db, "account", input.resolutionId), result);
    assert.equal(listLocalTasks(db, "account").length, 2);
    assert.equal(listPendingSyncOperations(db, "account").length, 1);
    assert.equal(readSyncConflicts(db, "account").length, 0);
    assert.equal(readSyncResolution(db, "other", input.resolutionId), null);
  } finally {
    db.close();
    rmSync(path, { force: true });
  }
});
test("stale local and refreshed remote versions cannot apply the old choice", () => {
  const db = open();
  try {
    const f = fixture(db);
    const input = resolution(f);
    const newer = executeTaskEvolution(f.remote, action(f.remote, "更新的云端进展"), new Date().toISOString());
    assert.throws(() => resolveSyncConflict(db, { ...input, remote: newer }), /云端版本/);
    refreshSyncConflict(db, {
      accountId: "account",
      taskId: f.local.id,
      operationId: f.pending.operationId,
      remote: newer,
    });
    assert.throws(() => resolveSyncConflict(db, input), /云端版本/);
    executeLocalTaskEvolution(db, "account", f.local.id, action(f.local, "较新的本地进展"));
    assert.throws(() => resolveSyncConflict(db, input), /本地版本/);
    assert.equal(listLocalTasks(db, "account").length, 1);
    assert.equal(readSyncConflicts(db, "account").length, 1);
  } finally {
    db.close();
  }
});
test("failure after copy creation rolls back the copy, receipt and queue changes", () => {
  const db = open();
  try {
    const f = fixture(db);
    db.exec(
      `CREATE TRIGGER reject_resolution BEFORE UPDATE ON tasks WHEN NEW.id = '${f.local.id}' BEGIN SELECT RAISE(ABORT, 'forced failure'); END;`,
    );
    const input = resolution(f);
    assert.throws(() => resolveSyncConflict(db, input), /forced failure/);
    assert.equal(getLocalTask(db, "account", input.copyTaskId), null);
    assert.deepEqual(getLocalTask(db, "account", f.local.id).evolution, f.local.evolution);
    assert.equal(readSyncResolution(db, "account", input.resolutionId), null);
    assert.equal(readSyncConflicts(db, "account").length, 1);
  } finally {
    db.close();
  }
});
test("adopting a cloud tombstone requires explicit discard confirmation and never resurrects it", () => {
  const db = open();
  try {
    const f = fixture(db);
    const remote = { ...f.remote, deletedAt: new Date().toISOString() };
    refreshSyncConflict(db, { accountId: "account", taskId: f.local.id, operationId: f.pending.operationId, remote });
    const input = resolution(f, { remote, expectedRemote: remote, mode: "use_cloud" });
    assert.throws(() => resolveSyncConflict(db, input), /请确认/);
    resolveSyncConflict(db, { ...input, discardConfirmed: true });
    assert.equal(listLocalTasks(db, "account").length, 0);
    assert.equal(listPendingSyncOperations(db, "account").length, 0);
  } finally {
    db.close();
  }
});
for (const deleted of [false, true])
  test(`uncommitted descendants are preserved and detached (deleted=${deleted}); healthy tasks bypass the blocked group`, () => {
    const db = open();
    try {
      const f = fixture(db);
      const branchCommand = {
        operationId: "branch",
        expectedRevision: 1,
        action: { type: "create_branch", title: "方案", question: "验证？" },
      };
      const source = executeLocalTaskEvolution(db, "account", f.local.id, branchCommand);
      const transferred = transferLocalTaskBranch(db, "account", source.id, {
        operationId: "transfer",
        expectedRevision: 2,
        action: {
          type: "transfer_branch",
          branchId: "branch",
          targetTaskId: randomUUID(),
          goal: { objective: "独立任务", successCriteria: "完成验证" },
          reason: "独立",
        },
      });
      const child = transferred.task;
      if (deleted) deleteLocalTask(db, "account", child.id);
      const healthy = createLocalTask(db, "account", { title: "正常任务", tags: [] });
      assert.deepEqual(
        listPendingSyncOperations(db, "account", 1).map((op) => op.taskId),
        [healthy.id],
      );
      const currentConflict = readSyncConflicts(db, "account")[0];
      resolveSyncConflict(
        db,
        resolution({ ...f, local: transferred.source, pending: { operationId: currentConflict.operationId } }),
      );
      const operation = listPendingSyncOperations(db, "account").find((op) => op.taskId === child.id);
      assert.equal(operation.operation, deleted ? "delete" : "upsert");
      assert.equal(Boolean(operation.payload.deletedAt), deleted);
      const preserved = operation.payload;
      assert.equal(preserved.evolution.detachedTaskLinksThrough, preserved.evolution.revision);
      assert.equal(preserved.evolution.origin.taskId, source.id);
      assert.equal(getLocalTask(db, "account", child.id) === null, deleted);
    } finally {
      db.close();
    }
  });
