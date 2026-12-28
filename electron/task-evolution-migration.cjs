function migrateTaskEvolution(database) {
  database.transaction(() => {
    const columns = database.prepare("PRAGMA table_info(tasks)").all();
    if (!columns.some((column) => column.name === "planned_date")) {
      database.exec("ALTER TABLE tasks ADD COLUMN planned_date TEXT");
    }
    if (!columns.some((column) => column.name === "evolution_json")) {
      database.exec("ALTER TABLE tasks ADD COLUMN evolution_json TEXT");
    }
    if (!columns.some((column) => column.name === "sync_base_json")) {
      database.exec("ALTER TABLE tasks ADD COLUMN sync_base_json TEXT");
    }
    if (!columns.some((column) => column.name === "restored_from_backup")) {
      database.exec("ALTER TABLE tasks ADD COLUMN restored_from_backup INTEGER NOT NULL DEFAULT 0");
    }
    const queueColumns = database.prepare("PRAGMA table_info(sync_queue)").all();
    if (!queueColumns.some((column) => column.name === "touched_fields_json")) {
      database.exec("ALTER TABLE sync_queue ADD COLUMN touched_fields_json TEXT");
    }
    database.exec(`
      CREATE INDEX IF NOT EXISTS sync_queue_latest ON sync_queue(account_id, task_id, id);
      CREATE TABLE IF NOT EXISTS sync_checkpoints (account_id TEXT PRIMARY KEY, watermark TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sync_download_issues (
        account_id TEXT NOT NULL, task_id TEXT NOT NULL, reason TEXT NOT NULL, checked_at TEXT NOT NULL,
        PRIMARY KEY (account_id, task_id)
      );
      CREATE TABLE IF NOT EXISTS sync_history (
        id INTEGER PRIMARY KEY, account_id TEXT NOT NULL, source TEXT NOT NULL,
        snapshot TEXT NOT NULL, saved_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sync_history_account ON sync_history(account_id, id);
      CREATE TABLE IF NOT EXISTS sync_conflicts (
        account_id TEXT NOT NULL, task_id TEXT NOT NULL, operation_id TEXT NOT NULL,
        remote_json TEXT NOT NULL, detected_at TEXT NOT NULL,
        PRIMARY KEY (account_id, task_id)
      );
      CREATE TABLE IF NOT EXISTS sync_resolutions (
        account_id TEXT NOT NULL, resolution_id TEXT NOT NULL, task_id TEXT NOT NULL,
        input_json TEXT NOT NULL, copy_task_id TEXT,
        PRIMARY KEY (account_id, resolution_id)
      );
    `);
  })();
}
module.exports = { migrateTaskEvolution };
