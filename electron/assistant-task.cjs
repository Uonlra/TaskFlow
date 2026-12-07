const { createHash } = require("node:crypto");
const { createLocalTask, getLocalTask } = require("./local-tasks.cjs");
const { getWorkspace } = require("./workspace.cjs");

function searchAssistantTasks(database, { accountId, query, page } = {}) {
  if (getWorkspace(database).accountId !== accountId) throw new Error("工作区已更换，请重新搜索。");
  if (typeof query !== "string" || !query.trim()) throw new TypeError("请输入要搜索的关键词。");
  if (query.trim().length > 200) throw new TypeError("搜索关键词最多 200 个字符。");
  if (!Number.isSafeInteger(page) || page < 1) throw new TypeError("搜索页码无效。");
  const keyword = query.trim().toLowerCase();
  const rows = database
    .prepare(
      `
    SELECT id, title, description, tags_json, status, priority, due_date
    FROM tasks WHERE account_id = ? AND deleted_at IS NULL
    ORDER BY updated_at DESC, id DESC
  `,
    )
    .iterate(accountId);
  const matches = [];
  // SQLite's built-in lower() only folds ASCII; use the task list's Unicode substring semantics.
  for (const row of rows) {
    if (
      row.title.toLowerCase().includes(keyword) ||
      row.description.toLowerCase().includes(keyword) ||
      JSON.parse(row.tags_json).some((tag) => tag.toLowerCase().includes(keyword))
    ) {
      matches.push({
        id: row.id,
        title: row.title,
        priority: row.priority,
        status: row.status,
        dueDate: row.due_date ?? undefined,
      });
    }
  }
  const pageSize = 10;
  const lastPage = Math.max(1, Math.ceil(matches.length / pageSize));
  const currentPage = Math.min(page, lastPage);
  return {
    tasks: matches.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    total: matches.length,
    page: currentPage,
    hasNext: currentPage < lastPage,
  };
}

const draftFields = new Set(["title", "description", "priority", "status", "dueDate"]);
function validDraft(values) {
  if (!values || typeof values !== "object" || Object.keys(values).some((field) => !draftFields.has(field)))
    return false;
  if (typeof values.title !== "string" || !values.title.trim() || typeof values.description !== "string") return false;
  if (values.status !== "todo" || !["low", "medium", "high"].includes(values.priority)) return false;
  if (values.dueDate === undefined || values.dueDate === "") return true;
  if (typeof values.dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(values.dueDate)) return false;
  const date = new Date(values.dueDate + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === values.dueDate;
}

function saveAssistantTask(database, { accountId, key, values } = {}) {
  if (getWorkspace(database).accountId !== accountId)
    return { status: 403, message: "当前工作区已更换，请重新打开助手核对。" };
  if (
    typeof key !== "string" ||
    !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(key) ||
    !validDraft(values)
  )
    return { status: 400, message: "任务草稿内容或确认标识格式不正确。" };
  // Use the same Appwrite-compatible row ID as the web confirmation endpoint.
  const id = createHash("sha256")
    .update(JSON.stringify(["task-create", accountId, key.toLowerCase()]))
    .digest("hex")
    .slice(0, 32);
  return database.transaction(() => {
    const row = database.prepare("SELECT account_id, deleted_at FROM tasks WHERE id = ?").get(id);
    if (!row) {
      createLocalTask(database, accountId, values, undefined, id);
      return { id };
    }
    if (row.account_id !== accountId || row.deleted_at)
      return { status: 409, message: "这次确认对应的任务已无法查看，请核对任务列表。" };
    const task = getLocalTask(database, accountId, id);
    if (
      task.title !== values.title.trim() ||
      task.description !== values.description ||
      task.priority !== values.priority ||
      task.status !== values.status ||
      task.dueDate !== (values.dueDate || undefined) ||
      task.tags.length ||
      task.plannedDate ||
      task.evolution
    )
      return { status: 409, message: "这次确认对应的任务内容已不同，请查看任务详情。", taskId: id };
    return { id };
  })();
}

module.exports = { saveAssistantTask, searchAssistantTasks };
