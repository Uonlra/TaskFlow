const crypto = require("node:crypto");
const {
  assertOrdinaryTaskEdit,
  mergeOrdinaryTaskEdit,
  buildTransferredTask,
  changedTaskFields,
  executeTaskEvolution,
  transferTaskBranch,
  orderTaskTransfers,
  readTaskEvolutionJson,
  parseTaskEvolution,
  restoreTaskEvolution,
  projectTaskEvolution,
  assertEvolutionExtension,
  assertTaskEvolutionProjection,
  parseTaskBackupRecords,
  sameTaskBackupContent,
  createTaskRestoreSummary,
} = require("./generated/task-evolution.cjs");

const TASK_STATUSES = new Set(["todo", "in_progress", "done"]);
const TASK_PRIORITIES = new Set(["low", "medium", "high"]);

function normalizeAccountId(accountId) {
  if (typeof accountId !== "string" || accountId.trim().length === 0) {
    throw new TypeError("本地任务操作缺少账户标识。");
  }

  return accountId.trim();
}

function normalizeTaskInput(input) {
  if (!input || typeof input !== "object") {
    throw new TypeError("任务信息格式不正确。");
  }

  const title = typeof input.title === "string" ? input.title.trim() : "";
  const description = typeof input.description === "string" ? input.description : "";
  const status = input.status ?? "todo";
  const priority = input.priority ?? "medium";

  if (!title) throw new TypeError("标题至少需要 1 个字符。");
  if (!TASK_STATUSES.has(status)) throw new TypeError("任务状态不正确。");
  if (!TASK_PRIORITIES.has(priority)) throw new TypeError("任务优先级不正确。");

  if (input.plannedDate != null && input.plannedDate !== "") {
    if (typeof input.plannedDate !== "string") throw new TypeError("计划执行日无效。");
    const day = new Date(input.plannedDate + "T00:00:00Z");
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(input.plannedDate) ||
      !Number.isFinite(+day) ||
      day.toISOString().slice(0, 10) !== input.plannedDate
    )
      throw new TypeError("计划执行日无效。");
  }
  const tags = Array.from(
    new Set(
      (Array.isArray(input.tags) ? input.tags : String(input.tags ?? "").split(/[，,]/))
        .filter((tag) => typeof tag === "string")
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  );

  return {
    title,
    description,
    status,
    priority,
    tags,
    plannedDate: input.plannedDate || undefined,
    dueDate: typeof input.dueDate === "string" && input.dueDate ? input.dueDate : undefined,
  };
}

function mapTaskRow(row) {
  const task = {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    tags: JSON.parse(row.tags_json),
    plannedDate: row.planned_date ?? undefined,
    dueDate: row.due_date ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at ?? undefined,
    ...(row.evolution_json != null ? { evolution: readTaskEvolutionJson(row.evolution_json, row.id) } : {}),
  };
  assertTaskEvolutionProjection(task);
  return task;
}

function queueOperation(database, input) {
  if (input.accountId === "local:device") {
    database
      .prepare("UPDATE tasks SET sync_state = 'local' WHERE id = ? AND account_id = ?")
      .run(input.taskId, input.accountId);
    return;
  }
  let payload = input.payload;
  const previous = database
    .prepare(
      "SELECT payload_json, touched_fields_json FROM sync_queue WHERE account_id=? AND task_id=? ORDER BY id DESC LIMIT 1",
    )
    .get(input.accountId, input.taskId);
  const prior = previous && JSON.parse(previous.payload_json);
  // Keep the intent of a revert, even if an earlier upload succeeded without a reply.
  const touched =
    prior && !input.resetBase
      ? [...new Set([...JSON.parse(previous.touched_fields_json ?? "[]"), ...changedTaskFields(prior, payload)])]
      : [];
  if (input.operation === "upsert" && payload.plannedDate === undefined) {
    // The queue sends the newest snapshot. Carry a pending date clear through later unrelated edits.
    if (input.clearedPlan || prior?.plannedDate === "") {
      payload = { ...payload, plannedDate: "" };
    }
  }
  // The replacement has a fresh operation ID. Late acknowledgements cannot delete it.
  database.prepare("DELETE FROM sync_queue WHERE account_id=? AND task_id=?").run(input.accountId, input.taskId);
  database
    .prepare(
      `INSERT INTO sync_queue
        (operation_id, account_id, task_id, operation, payload_json, touched_fields_json, client_updated_at, created_at)
       VALUES (@operationId, @accountId, @taskId, @operation, @payloadJson, @touchedFieldsJson, @clientUpdatedAt, @createdAt)`,
    )
    .run({
      operationId: crypto.randomUUID(),
      accountId: input.accountId,
      taskId: input.taskId,
      operation: input.operation,
      payloadJson: JSON.stringify(payload),
      touchedFieldsJson: touched.length ? JSON.stringify(touched) : null,
      clientUpdatedAt: input.clientUpdatedAt,
      createdAt: input.clientUpdatedAt,
    });
}

function createLocalTask(database, accountId, input, preparedTask, id = preparedTask?.id ?? crypto.randomUUID()) {
  const normalizedAccountId = normalizeAccountId(accountId);
  const taskInput = normalizeTaskInput(input);
  assertTaskEvolutionProjection(input);
  const now = preparedTask?.createdAt ?? new Date().toISOString();
  let task = preparedTask ?? {
    id,
    title: taskInput.title,
    description: taskInput.description,
    status: taskInput.status,
    priority: taskInput.priority,
    tags: taskInput.tags,
    dueDate: taskInput.dueDate,
    plannedDate: taskInput.plannedDate,
    createdAt: now,
    updatedAt: now,
    completedAt: taskInput.status === "done" ? now : undefined,
  };
  if (input.evolution && !preparedTask)
    task = projectTaskEvolution(task, restoreTaskEvolution(input.evolution, id), now);

  const transaction = database.transaction(() => {
    database
      .prepare(
        `INSERT INTO tasks
          (id, account_id, title, description, status, priority, tags_json, due_date, planned_date, completed_at, created_at, updated_at, sync_state, evolution_json)
         VALUES (@id, @accountId, @title, @description, @status, @priority, @tagsJson, @dueDate, @plannedDate, @completedAt, @createdAt, @updatedAt, 'pending', @evolutionJson)`,
      )
      .run({
        id: task.id,
        accountId: normalizedAccountId,
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        tagsJson: JSON.stringify(task.tags),
        dueDate: task.dueDate ?? null,
        plannedDate: task.plannedDate || null,
        completedAt: task.completedAt ?? null,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
        evolutionJson: task.evolution ? JSON.stringify(task.evolution) : null,
      });

    queueOperation(database, {
      accountId: normalizedAccountId,
      taskId: task.id,
      operation: "upsert",
      payload: task,
      clientUpdatedAt: task.updatedAt,
    });
  });

  transaction();
  return task;
}

function restoreLocalTaskBackups(database, accountId, input) {
  const account = normalizeAccountId(accountId);
  const backups = parseTaskBackupRecords(input);
  const summary = createTaskRestoreSummary();
  const findTask = database.prepare("SELECT * FROM tasks WHERE id = ?");
  const markRestored = database.prepare(`UPDATE tasks SET restored_from_backup = 1, deleted_at = NULL,
    updated_at = ?, sync_state = 'pending' WHERE id = ? AND account_id = ?`);
  return database.transaction(() => {
    for (const backup of backups) {
      const existing = findTask.get(backup.id);
      if (existing && (existing.account_id !== account || !sameTaskBackupContent(mapTaskRow(existing), backup))) {
        summary.conflict++;
        continue;
      }
      if (existing && !existing.deleted_at) {
        summary.unchanged++;
        continue;
      }
      const task = { ...backup, updatedAt: nextTaskTimestamp(existing?.updated_at) };
      if (!existing) createLocalTask(database, account, task, task);
      markRestored.run(task.updatedAt, task.id, account);
      if (existing || account === "local:device") {
        queueOperation(database, {
          accountId: account,
          taskId: task.id,
          operation: "upsert",
          payload: task,
          clientUpdatedAt: task.updatedAt,
        });
      }
      summary.restored++;
    }
    return summary;
  })();
}

function updateLocalTask(database, accountId, taskId, values) {
  const normalizedAccountId = normalizeAccountId(accountId);
  const current = getTaskRow(database, normalizedAccountId, taskId);
  if (!current) throw new Error("任务不存在。");
  const taskBefore = mapTaskRow(current);
  const input = mergeOrdinaryTaskEdit(taskBefore, values);
  const taskInput = normalizeTaskInput(input);
  assertOrdinaryTaskEdit(taskBefore, taskInput);

  const now = nextTaskTimestamp(current.updated_at);
  const task = {
    id: current.id,
    title: taskInput.title,
    description: taskInput.description,
    status: taskInput.status,
    priority: taskInput.priority,
    tags: taskInput.tags,
    dueDate: taskInput.dueDate,
    plannedDate: input.plannedDate === undefined ? (current.planned_date ?? undefined) : taskInput.plannedDate,
    createdAt: current.created_at,
    updatedAt: now,
    completedAt: taskInput.status === "done" ? (current.completed_at ?? now) : undefined,
    ...(current.evolution_json ? { evolution: readTaskEvolutionJson(current.evolution_json, taskId) } : {}),
  };

  const transaction = database.transaction(() => {
    database
      .prepare(
        `UPDATE tasks
         SET title = @title, description = @description, status = @status, priority = @priority,
             tags_json = @tagsJson, due_date = @dueDate, planned_date = @plannedDate, completed_at = @completedAt,
             updated_at = @updatedAt, deleted_at = NULL, sync_state = 'pending'
         WHERE id = @id AND account_id = @accountId AND deleted_at IS NULL`,
      )
      .run({
        id: task.id,
        accountId: normalizedAccountId,
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        tagsJson: JSON.stringify(task.tags),
        dueDate: task.dueDate ?? null,
        plannedDate: task.plannedDate || null,
        completedAt: task.completedAt ?? null,
        updatedAt: task.updatedAt,
      });

    queueOperation(database, {
      clearedPlan: Boolean(current.planned_date && !task.plannedDate),
      accountId: normalizedAccountId,
      taskId: task.id,
      operation: "upsert",
      payload: task,
      clientUpdatedAt: task.updatedAt,
    });
  });

  transaction();
  return task;
}

function updateLocalTaskStatus(database, accountId, taskId, status) {
  const current = getTaskRow(database, normalizeAccountId(accountId), taskId);
  if (!current) throw new Error("任务不存在。");
  return updateLocalTask(database, accountId, taskId, {
    title: current.title,
    description: current.description,
    status,
    priority: current.priority,
    tags: JSON.parse(current.tags_json),
    dueDate: current.due_date ?? undefined,
  });
}

function getTaskRow(database, accountId, taskId) {
  if (typeof taskId !== "string" || taskId.trim().length === 0) {
    throw new TypeError("任务标识不正确。");
  }

  return database
    .prepare("SELECT * FROM tasks WHERE id = ? AND account_id = ? AND deleted_at IS NULL")
    .get(taskId, accountId);
}

function executeLocalTaskEvolution(database, accountId, taskId, command) {
  const normalizedAccountId = normalizeAccountId(accountId);
  return database.transaction(() => {
    const current = getLocalTask(database, normalizedAccountId, taskId);
    if (!current) throw new Error("任务不存在。");
    const task = executeTaskEvolution(current, command, nextTaskTimestamp(current.updatedAt));
    if (task === current) return current;
    database
      .prepare(
        `UPDATE tasks SET title = @title, status = @status, completed_at = @completedAt,
      evolution_json = @evolutionJson, updated_at = @updatedAt, sync_state = 'pending'
      WHERE id = @id AND account_id = @accountId AND deleted_at IS NULL`,
      )
      .run({
        id: taskId,
        accountId: normalizedAccountId,
        title: task.title,
        status: task.status,
        completedAt: task.completedAt ?? null,
        evolutionJson: JSON.stringify(task.evolution),
        updatedAt: task.updatedAt,
      });
    queueOperation(database, {
      accountId: normalizedAccountId,
      taskId,
      operation: "upsert",
      payload: task,
      clientUpdatedAt: task.updatedAt,
    });
    return task;
  })();
}

function transferLocalTaskBranch(database, accountId, taskId, command) {
  const normalized = normalizeAccountId(accountId);
  return database.transaction(() => {
    const current = getLocalTask(database, normalized, taskId);
    if (!current) throw new Error("任务不存在。");
    const result = transferTaskBranch(current, command, nextTaskTimestamp(current.updatedAt));
    if (!result.task) return { source: current, task: getLocalTask(database, normalized, command.action.targetTaskId) };
    createLocalTask(database, normalized, result.task, result.task);
    database
      .prepare(
        "UPDATE tasks SET evolution_json = ?, updated_at = ?, sync_state = 'pending' WHERE id = ? AND account_id = ? AND deleted_at IS NULL",
      )
      .run(JSON.stringify(result.source.evolution), result.source.updatedAt, taskId, normalized);
    queueOperation(database, {
      accountId: normalized,
      taskId,
      operation: "upsert",
      payload: result.source,
      clientUpdatedAt: result.source.updatedAt,
    });
    return { source: result.source, task: getLocalTask(database, normalized, result.task.id) };
  })();
}

function getLocalTask(database, accountId, taskId) {
  const row = getTaskRow(database, normalizeAccountId(accountId), taskId);
  return row ? mapTaskRow(row) : null;
}

function listLocalTasks(database, accountId) {
  const normalizedAccountId = normalizeAccountId(accountId);
  return database
    .prepare("SELECT * FROM tasks WHERE account_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC")
    .all(normalizedAccountId)
    .map(mapTaskRow);
}

function readSyncCheckpoint(database, accountId) {
  return (
    database.prepare("SELECT watermark FROM sync_checkpoints WHERE account_id=?").get(normalizeAccountId(accountId))
      ?.watermark ?? null
  );
}

function readSyncDownloadIssues(database, { accountId }) {
  return database
    .prepare(
      `
    SELECT task_id AS taskId, reason FROM sync_download_issues
    WHERE account_id = ? ORDER BY checked_at, task_id
  `,
    )
    .all(normalizeAccountId(accountId));
}

function applySyncDownload(database, { accountId, tasks, watermark, issues }) {
  accountId = normalizeAccountId(accountId);
  if (!Array.isArray(issues)) throw new TypeError("同步异常列表格式不正确。");
  return database.transaction(() => {
    // Commit the page contents, isolated IDs and cursor together so a crash cannot forget a row.
    upsertLocalTasks(database, accountId, tasks, watermark);
    const resolve = database.prepare("DELETE FROM sync_download_issues WHERE account_id = ? AND task_id = ?");
    const save = database.prepare(`
      INSERT INTO sync_download_issues(account_id,task_id,reason,checked_at) VALUES (?,?,?,?)
      ON CONFLICT(account_id,task_id) DO UPDATE SET reason=excluded.reason, checked_at=excluded.checked_at
    `);
    for (const task of tasks) resolve.run(accountId, task.id);
    const now = new Date().toISOString();
    for (const issue of issues) {
      if (
        typeof issue?.taskId !== "string" ||
        !issue.taskId.trim() ||
        !["invalid", "too_large", "unavailable"].includes(issue.reason)
      )
        throw new TypeError("同步异常记录格式不正确。");
      save.run(accountId, issue.taskId, issue.reason, now);
    }
    return database.prepare("SELECT count(*) AS n FROM sync_download_issues WHERE account_id = ?").get(accountId).n;
  })();
}

function upsertLocalTasks(database, accountId, tasks, watermark) {
  const normalizedAccountId = normalizeAccountId(accountId);
  if (!Array.isArray(tasks)) throw new TypeError("任务列表格式不正确。");

  const transaction = database.transaction(() => {
    const statement = database.prepare(`
      INSERT INTO tasks
        (id, account_id, title, description, status, priority, tags_json, due_date, planned_date, completed_at,
         created_at, updated_at, deleted_at, remote_updated_at, sync_state, evolution_json, sync_base_json)
      VALUES
        (@id, @accountId, @title, @description, @status, @priority, @tagsJson, @dueDate, @plannedDate, @completedAt,
         @createdAt, @updatedAt, @deletedAt, @remoteUpdatedAt, 'synced', @evolutionJson, @baseJson)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        description = excluded.description,
        status = excluded.status,
        priority = excluded.priority,
        tags_json = excluded.tags_json,
        due_date = excluded.due_date,
        planned_date = excluded.planned_date,
        completed_at = excluded.completed_at,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        remote_updated_at = excluded.remote_updated_at,
        sync_base_json = excluded.sync_base_json,
        evolution_json = excluded.evolution_json,
        restored_from_backup = 0,
        sync_state = 'synced'
      WHERE tasks.account_id = excluded.account_id
        AND (tasks.sync_base_json IS NULL OR tasks.remote_updated_at IS NULL OR julianday(tasks.remote_updated_at) <= julianday(excluded.remote_updated_at) OR @historyAdvance = 1)
        AND NOT EXISTS (
          SELECT 1 FROM sync_queue
          WHERE sync_queue.account_id = tasks.account_id
            AND sync_queue.task_id = tasks.id
        )
    `);

    for (const input of tasks) {
      const task = normalizeImportedTask(input);
      const currentRow = database
        .prepare("SELECT * FROM tasks WHERE id = ? AND account_id = ?")
        .get(task.id, normalizedAccountId);
      const current = currentRow ? mapTaskRow(currentRow) : null;
      if (
        database
          .prepare("SELECT 1 FROM sync_queue WHERE account_id = ? AND task_id = ?")
          .get(normalizedAccountId, task.id)
      )
        continue;
      if (current?.evolution) {
        if (task.evolution && current.evolution.revision > task.evolution.revision) {
          assertEvolutionExtension(task.evolution, current.evolution);
          continue;
        }
        assertEvolutionExtension(current.evolution, task.evolution);
      }
      statement.run({
        id: task.id,
        accountId: normalizedAccountId,
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        tagsJson: JSON.stringify(task.tags),
        dueDate: task.dueDate ?? null,
        plannedDate: task.plannedDate || null,
        completedAt: task.completedAt ?? null,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
        remoteUpdatedAt: input.updatedAt ?? task.updatedAt,
        baseJson: JSON.stringify(input),
        deletedAt: task.deletedAt ?? null,
        evolutionJson: task.evolution ? JSON.stringify(task.evolution) : null,
        historyAdvance: task.evolution && task.evolution.revision > (current?.evolution?.revision ?? -1) ? 1 : 0,
      });
    }
    if (watermark) {
      if (!Number.isFinite(Date.parse(watermark))) throw new Error("无效的同步时间。");
      database
        .prepare(
          `INSERT INTO sync_checkpoints(account_id,watermark) VALUES (?,?)
        ON CONFLICT(account_id) DO UPDATE SET watermark=excluded.watermark
        WHERE excluded.watermark > sync_checkpoints.watermark`,
        )
        .run(normalizedAccountId, new Date(watermark).toISOString());
    }
  });

  transaction();
  return listLocalTasks(database, normalizedAccountId);
}

function deleteLocalTask(database, accountId, taskId) {
  const normalizedAccountId = normalizeAccountId(accountId);
  if (normalizedAccountId === "local:device") {
    const current = getTaskRow(database, normalizedAccountId, taskId);
    if (current)
      database
        .prepare("UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ? AND account_id = ?")
        .run(nextTaskTimestamp(current.updated_at), nextTaskTimestamp(current.updated_at), taskId, normalizedAccountId);
    return;
  }
  const current = getTaskRow(database, normalizedAccountId, taskId);
  if (!current) return;

  const deletedAt = nextTaskTimestamp(current.updated_at);
  const transaction = database.transaction(() => {
    database
      .prepare(
        `UPDATE tasks
         SET deleted_at = @deletedAt, updated_at = @deletedAt, sync_state = 'pending'
         WHERE id = @id AND account_id = @accountId`,
      )
      .run({ id: taskId, accountId: normalizedAccountId, deletedAt });

    queueOperation(database, {
      accountId: normalizedAccountId,
      taskId,
      operation: "delete",
      payload: { ...mapTaskRow(current), deletedAt },
      clientUpdatedAt: deletedAt,
    });
  });

  transaction();
}

function listPendingSyncOperations(database, accountId, limit = 50) {
  const normalizedAccountId = normalizeAccountId(accountId);
  const normalizedLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 50;
  const findSource = database.prepare("SELECT evolution_json FROM tasks WHERE account_id = ? AND id = ?");

  const operations = database
    .prepare(
      `SELECT queue.operation_id, queue.account_id, queue.task_id, queue.operation,
              tasks.remote_updated_at, tasks.sync_base_json, tasks.restored_from_backup,
              queue.payload_json, queue.touched_fields_json,
              queue.client_updated_at, queue.attempts, queue.last_error, queue.created_at
       FROM sync_queue AS queue JOIN tasks ON tasks.id = queue.task_id AND tasks.account_id = queue.account_id
       WHERE queue.account_id = ?
         AND queue.id = (
           SELECT MAX(latest.id) FROM sync_queue AS latest
           WHERE latest.account_id = queue.account_id AND latest.task_id = queue.task_id
         )
       ORDER BY queue.id ASC`,
    )
    .all(normalizedAccountId)
    .map((row) => {
      const payload = JSON.parse(row.payload_json);
      let base = row.sync_base_json ? JSON.parse(row.sync_base_json) : undefined;
      const { origin, detachedTaskLinksThrough } = payload.evolution ?? {};
      if (
        !row.restored_from_backup &&
        !base &&
        row.remote_updated_at === null &&
        origin &&
        detachedTaskLinksThrough === undefined
      ) {
        // The parent may create this row before the child's first upload. Use the same
        // initial snapshot as the server to verify that its reply includes all local edits.
        const source = findSource.get(normalizedAccountId, origin.taskId);
        const history = readTaskEvolutionJson(source?.evolution_json, origin.taskId);
        const event = history?.events.find((item) => item.id === origin.eventId);
        if (
          event?.command?.action.targetTaskId === row.task_id &&
          event.revision > (history.detachedTaskLinksThrough ?? -1)
        ) {
          base = buildTransferredTask(history, origin.eventId);
        }
      }
      return {
        operationId: row.operation_id,
        accountId: row.account_id,
        taskId: row.task_id,
        operation: row.operation,
        payload,
        clientUpdatedAt: row.client_updated_at,
        baseUpdatedAt: row.remote_updated_at,
        ...(row.restored_from_backup ? { restoredFromBackup: true } : {}),
        ...(base ? { base } : {}),
        ...(row.touched_fields_json ? { touchedFields: JSON.parse(row.touched_fields_json) } : {}),
        attempts: row.attempts,
        lastError: row.last_error ?? undefined,
        createdAt: row.created_at,
      };
    });
  const blocked = new Set(
    database
      .prepare("SELECT task_id FROM sync_conflicts WHERE account_id = ?")
      .all(normalizedAccountId)
      .map((row) => row.task_id),
  );
  return orderTaskTransfers(operations)
    .filter((operation) => {
      const evolution = operation.payload?.evolution;
      if (evolution?.origin && evolution.detachedTaskLinksThrough === undefined && blocked.has(evolution.origin.taskId))
        blocked.add(operation.taskId);
      return !blocked.has(operation.taskId);
    })
    .slice(0, normalizedLimit);
}

function acknowledgeSyncOperations(database, accountId, operations) {
  const normalizedAccountId = normalizeAccountId(accountId);
  if (!Array.isArray(operations)) throw new TypeError("同步确认列表格式不正确。");

  const transaction = database.transaction(() => {
    const getOperation = database.prepare(
      `SELECT id, task_id, client_updated_at
       FROM sync_queue
       WHERE operation_id = ? AND account_id = ?`,
    );
    const deleteOperation = database.prepare("DELETE FROM sync_queue WHERE account_id = ? AND task_id = ? AND id <= ?");
    const markTaskSynced = database.prepare(
      `UPDATE tasks
       SET sync_state = 'synced'
       WHERE account_id = ?
         AND id = ?
         AND updated_at <= ?
         AND NOT EXISTS (
           SELECT 1 FROM sync_queue
           WHERE sync_queue.account_id = tasks.account_id
             AND sync_queue.task_id = tasks.id
         )`,
    );

    for (const input of operations) {
      if (!input || typeof input.operationId !== "string") continue;

      const row = getOperation.get(input.operationId, normalizedAccountId);
      if (!row) continue;

      deleteOperation.run(normalizedAccountId, row.task_id, row.id);
      database
        .prepare(
          "DELETE FROM sync_conflicts WHERE account_id = ? AND task_id = ? AND NOT EXISTS (SELECT 1 FROM sync_queue WHERE account_id = ? AND task_id = ?)",
        )
        .run(normalizedAccountId, row.task_id, normalizedAccountId, row.task_id);
      markTaskSynced.run(normalizedAccountId, row.task_id, row.client_updated_at);
    }
  });

  transaction();
}

function recordSyncOperationFailures(database, accountId, failures) {
  const normalizedAccountId = normalizeAccountId(accountId);
  if (!Array.isArray(failures)) throw new TypeError("同步失败列表格式不正确。");

  const update = database.prepare(
    `UPDATE sync_queue
     SET attempts = attempts + 1, last_error = ?
     WHERE operation_id = ? AND account_id = ?`,
  );

  const transaction = database.transaction(() => {
    for (const failure of failures) {
      if (!failure || typeof failure.operationId !== "string") continue;
      const message = typeof failure.message === "string" ? failure.message.slice(0, 500) : "同步失败。";
      update.run(message, failure.operationId, normalizedAccountId);
      if (failure.code === "conflict" && failure.remote) {
        const queued = database
          .prepare(
            "SELECT task_id FROM sync_queue WHERE account_id = ? AND operation_id = ? AND id = (SELECT MAX(q.id) FROM sync_queue q WHERE q.account_id = sync_queue.account_id AND q.task_id = sync_queue.task_id)",
          )
          .get(normalizedAccountId, failure.operationId);
        if (queued && failure.remote.id === queued.task_id) {
          normalizeImportedTask(failure.remote);
          database
            .prepare(
              "INSERT INTO sync_conflicts (account_id, task_id, operation_id, remote_json, detected_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(account_id, task_id) DO UPDATE SET operation_id=excluded.operation_id, remote_json=excluded.remote_json, detected_at=excluded.detected_at",
            )
            .run(
              normalizedAccountId,
              queued.task_id,
              failure.operationId,
              JSON.stringify(failure.remote),
              new Date().toISOString(),
            );
        }
      }
    }
  });

  transaction();
}

function settleSyncOperations(database, accountId, operations, tasks) {
  return database.transaction(() => {
    acknowledgeSyncOperations(database, accountId, operations);
    // A newer edit was based on the submitted fields, not on unseen fields merged on the server.
    const versions = new Map(tasks.map((task) => [task.id, task.updatedAt]));
    const rebase = database.prepare(`UPDATE tasks SET remote_updated_at=?, sync_base_json=?,
      restored_from_backup=CASE WHEN ? THEN 0 ELSE restored_from_backup END
      WHERE account_id=? AND id=? AND sync_state='pending'
      AND (remote_updated_at IS NULL OR julianday(remote_updated_at) <= julianday(?))`);
    for (const { submitted, restoredFromBackup } of operations) {
      const version = submitted && versions.get(submitted.id);
      if (version)
        rebase.run(version, JSON.stringify(submitted), restoredFromBackup ? 1 : 0, accountId, submitted.id, version);
    }
    return upsertLocalTasks(database, accountId, tasks);
  })();
}

module.exports = {
  readSyncCheckpoint,
  readSyncDownloadIssues,
  applySyncDownload,
  normalizeImportedTask,
  mapTaskRow,
  queueOperation,
  acknowledgeSyncOperations,
  createLocalTask,
  restoreLocalTaskBackups,
  executeLocalTaskEvolution,
  transferLocalTaskBranch,
  settleSyncOperations,
  deleteLocalTask,
  getLocalTask,
  listPendingSyncOperations,
  listLocalTasks,
  recordSyncOperationFailures,
  upsertLocalTasks,
  updateLocalTask,
  updateLocalTaskStatus,
};

function normalizeImportedTask(input) {
  const task = normalizeTaskInput(input);
  if (typeof input.id !== "string" || !input.id.trim()) throw new TypeError("任务标识不正确。");
  const createdAt = typeof input.createdAt === "string" ? input.createdAt : new Date().toISOString();
  const updatedAt = input.syncClientUpdatedAt ?? (typeof input.updatedAt === "string" ? input.updatedAt : createdAt);
  const evolution = input.evolution ? parseTaskEvolution(input.evolution, input.id) : undefined;
  // A nonblank cloud title may include spaces. Keep the original projection in the replica.
  if (evolution && (evolution.goal.objective !== input.title || evolution.status !== task.status))
    throw new Error("任务投影与演进记录不一致。");
  return {
    ...task,
    title: input.title,
    id: input.id,
    createdAt,
    updatedAt,
    deletedAt: input.deletedAt,
    completedAt: input.completedAt,
    ...(evolution ? { evolution } : {}),
  };
}

function nextTaskTimestamp(previous) {
  const lastTime = Date.parse(previous);
  return new Date(Math.max(Date.now(), Number.isFinite(lastTime) ? lastTime + 1 : 0)).toISOString();
}
