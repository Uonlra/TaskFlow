const {
  NEXT_PUBLIC_APPWRITE_ENDPOINT: endpoint,
  NEXT_PUBLIC_APPWRITE_PROJECT_ID: projectId,
  APPWRITE_API_KEY: apiKey,
  APPWRITE_DATABASE_ID: databaseId,
  APPWRITE_TASKS_TABLE_ID: tasksTableId,
  APPWRITE_ASSISTANT_SESSIONS_TABLE_ID: sessionsTableId,
  APPWRITE_DEEPSEEK_KEYS_TABLE_ID: configuredTable,
} = process.env;

const tableId = configuredTable?.trim() || "deepseek-keys";
if (!endpoint || !projectId || !apiKey || !databaseId) throw new Error("缺少 Appwrite 环境变量。");
if ([tasksTableId, sessionsTableId?.trim(), "assistant-sessions"].includes(tableId)) {
  throw new Error("DeepSeek 密钥需要独立的 Appwrite 表。");
}

const tables = `/tablesdb/${encodeURIComponent(databaseId)}/tables`;
const tablePath = `${tables}/${encodeURIComponent(tableId)}`;
const columnPath = `${tablePath}/columns/encryptedKey`;
const columnSize = 512;

async function request(path, method = "GET", data) {
  const result = await fetch(`${endpoint.replace(/\/$/, "")}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Appwrite-Project": projectId,
      "X-Appwrite-Key": apiKey,
      "X-Appwrite-Response-Format": "1.8.0",
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  return { status: result.status, ok: result.ok, data: await result.json().catch(() => null) };
}

let table = await request(tablePath);
if (table.status === 404) {
  const created = await request(tables, "POST", {
    tableId,
    name: "DeepSeek keys",
    permissions: [],
    rowSecurity: false,
  });
  if (!created.ok && created.status !== 409) throw new Error(`无法创建密钥表（HTTP ${created.status}）。`);
  table = await request(tablePath);
}
if (!table.ok) throw new Error(`无法读取密钥表（HTTP ${table.status}）。`);
if (!Array.isArray(table.data?.$permissions) || table.data.$permissions.length || table.data.rowSecurity !== false) {
  throw new Error("密钥表必须为私有表，表级权限为空且关闭行级权限。");
}

const existing = await request(columnPath);
if (existing.status === 404) {
  const created = await request(`${tablePath}/columns/string`, "POST", {
    key: "encryptedKey",
    size: columnSize,
    required: true,
  });
  if (!created.ok && created.status !== 409) throw new Error(`无法创建密钥列（HTTP ${created.status}）。`);
}
for (let attempt = 0; ; attempt += 1) {
  const result = await request(columnPath);
  const column = result.data;
  if (!result.ok || !column || ["failed", "stuck"].includes(column.status) || attempt >= 45) {
    throw new Error(`密钥列未就绪（HTTP ${result.status}）。`);
  }
  if (column.status === "available") {
    if (column.type !== "string" || !column.required || column.array || column.size < columnSize) {
      throw new Error("现有密钥列的格式或容量不兼容。");
    }
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

console.log(`APPWRITE_DEEPSEEK_KEYS_TABLE_ID=${tableId}`);
