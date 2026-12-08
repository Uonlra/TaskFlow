const {
  NEXT_PUBLIC_APPWRITE_ENDPOINT: endpoint,
  NEXT_PUBLIC_APPWRITE_PROJECT_ID: projectId,
  APPWRITE_API_KEY: key,
  APPWRITE_DATABASE_ID: databaseId,
  APPWRITE_TASKS_TABLE_ID: tasksTableId,
  APPWRITE_ASSISTANT_SESSIONS_TABLE_ID: configuredTableId,
} = process.env;
const tableId = configuredTableId?.trim() || "assistant-sessions";
if (!endpoint || !projectId || !key || !databaseId) throw new Error("缺少 Appwrite 环境变量。");
if (tableId === tasksTableId) throw new Error("会话需要独立的 Appwrite 表。");

const tablesPath = `/tablesdb/${encodeURIComponent(databaseId)}/tables`;
const tablePath = `${tablesPath}/${encodeURIComponent(tableId)}`;

async function request(path, method = "GET", body) {
  const response = await fetch(`${endpoint.replace(/\/$/, "")}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Appwrite-Project": projectId,
      "X-Appwrite-Key": key,
      "X-Appwrite-Response-Format": "1.8.0",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, ok: response.ok, data: await response.json().catch(() => null) };
}

const tx = await request("/tablesdb/transactions", "POST", { ttl: 60 });
if (!tx.ok || !tx.data?.$id) throw new Error(`Appwrite 事务不可用（HTTP ${tx.status}）。`);
const rollback = await request(`/tablesdb/transactions/${encodeURIComponent(tx.data.$id)}`, "PATCH", {
  rollback: true,
});
if (!rollback.ok) throw new Error(`Appwrite 事务回滚探测失败（HTTP ${rollback.status}）。`);

let table = await request(tablePath);
if (table.status === 404) {
  const create = await request(tablesPath, "POST", {
    tableId,
    name: "Assistant sessions",
    permissions: [],
    rowSecurity: false,
  });
  if (!create.ok && create.status !== 409) throw new Error(`无法创建会话表（HTTP ${create.status}）。`);
  table = await request(tablePath);
}
if (!table.ok) throw new Error(`无法读取会话表（HTTP ${table.status}）。`);
if (!Array.isArray(table.data.$permissions) || table.data.$permissions.length || table.data.rowSecurity) {
  throw new Error("会话表必须为私有表，表级权限为空且关闭行级权限。");
}

for (const column of [
  { key: "revision", size: 36 },
  { key: "payload", size: 1_048_576 },
]) {
  const path = `${tablePath}/columns/${column.key}`;
  const existing = await request(path);
  if (existing.status === 404) {
    const create = await request(`${tablePath}/columns/string`, "POST", { ...column, required: true });
    if (!create.ok && create.status !== 409) throw new Error(`创建 ${column.key} 失败（HTTP ${create.status}）。`);
  }
  for (let attempt = 0; ; attempt++) {
    const result = await request(path);
    const field = result.data;
    if (!result.ok || !field || ["failed", "stuck"].includes(field.status) || attempt >= 45) {
      throw new Error(`列 ${column.key} 未就绪（HTTP ${result.status}）。`);
    }
    if (field.status === "available") {
      if (field.type !== "string" || !field.required || field.array || field.size < column.size) {
        throw new Error(`列 ${column.key} 的格式或容量不兼容。`);
      }
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
console.log(`APPWRITE_ASSISTANT_SESSIONS_TABLE_ID=${tableId}`);
