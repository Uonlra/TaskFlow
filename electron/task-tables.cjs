const { migrateTaskEvolution } = require("./task-evolution-migration.cjs");

function initializeTaskTables(connection) {
  connection.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      priority TEXT NOT NULL,
      tags_json TEXT NOT NULL DEFAULT '[]',
      due_date TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      remote_updated_at TEXT,
      sync_state TEXT NOT NULL DEFAULT 'pending'
    );

    CREATE INDEX IF NOT EXISTS tasks_account_updated_idx
      ON tasks (account_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      operation_id TEXT NOT NULL UNIQUE,
      account_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      client_updated_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS sync_queue_pending_idx
      ON sync_queue (account_id, created_at ASC);
  `);

  migrateTaskEvolution(connection);
}

module.exports = { initializeTaskTables };
