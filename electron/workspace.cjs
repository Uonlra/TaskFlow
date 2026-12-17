const { mapTaskRow, queueOperation } = require("./local-tasks.cjs");

const LOCAL_WORKSPACE = "local:device";

function getWorkspace(database) {
  database.exec("CREATE TABLE IF NOT EXISTS desktop_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const row = database.prepare("SELECT value FROM desktop_settings WHERE key = 'workspace'").get();
  return row ? JSON.parse(row.value) : { accountId: LOCAL_WORKSPACE, syncEnabled: false };
}

function setWorkspace(database, workspace) {
  database
    .prepare("INSERT OR REPLACE INTO desktop_settings (key, value) VALUES ('workspace', ?)")
    .run(JSON.stringify(workspace));
  return workspace;
}

function tasksToConnect(database) {
  const rows = database
    .prepare("SELECT * FROM tasks WHERE account_id = ? ORDER BY updated_at DESC")
    .all(LOCAL_WORKSPACE);
  const tasks = rows.map((row) => ({ ...mapTaskRow(row), deletedAt: row.deleted_at ?? undefined }));
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const children = new Map();
  const parentOf = (task) =>
    task.evolution?.detachedTaskLinksThrough === undefined ? task.evolution?.origin?.taskId : undefined;
  for (const task of tasks) {
    const parentId = parentOf(task);
    if (parentId) {
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(task);
    }
  }
  const work = tasks.filter((task) => !task.deletedAt);
  const selected = new Map();
  // Transfer transactions materialize their targets. Preserve tombstones connected
  // to a live task so ancestors can be verified and deleted targets stay deleted.
  while (work.length) {
    const task = work.pop();
    if (selected.has(task.id)) continue;
    selected.set(task.id, task);
    const parent = byId.get(parentOf(task));
    if (parent) work.push(parent);
    for (const child of children.get(task.id) ?? []) work.push(child);
  }
  return selected.values();
}

function connectWorkspace(database, accountId) {
  if (typeof accountId !== "string" || !accountId.trim() || accountId === LOCAL_WORKSPACE) {
    throw new Error("请选择有效的云端账户。");
  }
  const previous = getWorkspace(database);
  return database.transaction(() => {
    if (previous.accountId === LOCAL_WORKSPACE) {
      const tasks = tasksToConnect(database);
      database
        .prepare("UPDATE tasks SET account_id = ?, sync_state = 'pending' WHERE account_id = ?")
        .run(accountId, LOCAL_WORKSPACE);
      for (const task of tasks) {
        queueOperation(database, {
          accountId,
          taskId: task.id,
          operation: task.deletedAt ? "delete" : "upsert",
          payload: task,
          clientUpdatedAt: task.updatedAt,
        });
      }
    }
    return setWorkspace(database, { accountId, syncEnabled: true });
  })();
}

function pauseWorkspace(database) {
  return setWorkspace(database, { ...getWorkspace(database), syncEnabled: false });
}

module.exports = { getWorkspace, connectWorkspace, pauseWorkspace, LOCAL_WORKSPACE };
