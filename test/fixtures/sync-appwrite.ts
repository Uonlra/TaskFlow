import type { AppwriteTaskRow } from "@/shared/lib/appwrite/schemas/task-row.schema";

type Query = { method: string; attribute?: keyof AppwriteTaskRow; values?: (string | number | Query)[] };

// In-memory TablesDB boundary for the sync tests. All routing, row mapping,
// transaction logic, request serialization and SQLite code run unmocked.
export class SyncAppwrite {
  readonly rows = new Map<string, AppwriteTaskRow>();
  readonly scans: number[] = [];
  readonly listQueries: Query[][] = [];
  private readonly transactions = new Map<string, Map<string, AppwriteTaskRow>>();
  private readonly restoredOwners = new Map<string, string>();
  private clock = Date.parse("2026-01-01T00:00:00Z");
  user = "account";
  writes = 0;
  failNextPage = false;

  respond(url: URL, init: RequestInit) {
    const reply = (value: unknown, status = 200) => Response.json(value, { status });
    const path = url.pathname;
    if (path === "/account") return reply({ $id: this.user });
    const body = JSON.parse(String(init.body ?? "{}"));
    if (path === "/tablesdb/transactions") {
      const id = crypto.randomUUID();
      this.transactions.set(id, new Map());
      return reply({ $id: id });
    }
    if (path.startsWith("/tablesdb/transactions/")) {
      const id = path.split("/").at(-1)!;
      const staged = this.transactions.get(id)!;
      if (body.commit) {
        for (const [key, value] of staged) this.rows.set(key, value);
        this.writes++;
      }
      this.transactions.delete(id);
      return reply({});
    }
    const rowsPath = "/tablesdb/db/tables/tasks/rows";
    if (path === rowsPath && init.method === "GET") {
      const queries: Query[] = url.searchParams.getAll("queries[]").map((item) => JSON.parse(item));
      this.listQueries.push(queries);
      const value = (method: string) => queries.find((query) => query.method === method)?.values?.[0];
      const cursor = value("cursorAfter") as string | undefined;
      if (cursor && this.failNextPage) {
        this.failNextPage = false;
        return reply({ message: "分页中断" }, 503);
      }
      const latest = queries.some((query) => query.method === "orderDesc" && query.attribute === "$updatedAt");
      const matching = [...this.rows.values()]
        .filter((row) => !this.restoredOwners.has(row.$id) || this.restoredOwners.get(row.$id) === this.user)
        .filter((row) => queries.every((query) => matchesQuery(row, query)))
        .sort((a, b) => compareRows(a, b, queries));
      const cursorIndex = cursor ? matching.findIndex((row) => row.$id === cursor) : -1;
      const remaining =
        cursor && cursorIndex < 0 ? matching.filter((row) => row.$id > cursor) : matching.slice(cursorIndex + 1);
      const offset = Number(value("offset") ?? 0);
      const rows = remaining.slice(offset, offset + Number(value("limit") ?? 25));
      const select = queries.find((query) => query.method === "select")?.values;
      if (!latest) this.scans.push(rows.length);
      return reply({
        total: url.searchParams.get("total") === "false" ? 0 : matching.length,
        rows: select
          ? rows.map((row) => Object.fromEntries(Object.entries(row).filter(([field]) => select.includes(field))))
          : rows,
      });
    }
    if (!path.startsWith(rowsPath)) throw new Error("Unexpected Appwrite path: " + path);
    const id = body.rowId ?? path.split("/").at(-1);
    const target = body.transactionId ? this.transactions.get(body.transactionId)! : this.rows;
    const current = target.get(id) ?? this.rows.get(id);
    const headers = new Headers(init.headers);
    if (body.data && ("$createdAt" in body.data || "$updatedAt" in body.data)) {
      const permissions = ["read", "update", "delete"].map((action) => `${action}("user:${this.user}")`);
      if (
        init.method !== "POST" ||
        !headers.has("X-Appwrite-Key") ||
        headers.has("X-Appwrite-Session") ||
        "$updatedAt" in body.data ||
        JSON.stringify(permissions) !== JSON.stringify(body.permissions)
      )
        return reply({ message: "Invalid timestamp override or permissions" }, 403);
    }
    if (init.method === "POST" && current) return reply({}, 409);
    if (init.method !== "POST" && !current) return reply({}, 404);
    if (
      this.restoredOwners.has(id) &&
      (this.restoredOwners.get(id) !== this.user || !headers.has("X-Appwrite-Session"))
    )
      return reply({}, 404);
    if (init.method === "GET") return reply(current);
    const now = new Date(++this.clock).toISOString();
    const row = { $id: id, $createdAt: now, ...current, ...body.data, $updatedAt: now };
    target.set(id, row);
    if (init.method === "POST" && "$createdAt" in body.data) this.restoredOwners.set(id, this.user);
    if (target === this.rows) this.writes++;
    return reply(row);
  }
}

function matchesQuery(row: AppwriteTaskRow, query: Query): boolean {
  const values = query.values ?? [];
  const column = query.attribute ? row[query.attribute] : undefined;
  switch (query.method) {
    case "and":
      return (values as Query[]).every((child) => matchesQuery(row, child));
    case "or":
      return (values as Query[]).some((child) => matchesQuery(row, child));
    case "equal":
      return values.some((value) => column === value);
    case "notEqual":
      return values.every((value) => column !== value);
    case "isNull":
      return column == null;
    case "isNotNull":
      return column != null;
    case "greaterThanEqual":
      return typeof column === "string" && column >= String(values[0]);
    case "lessThan":
      return typeof column === "string" && column < String(values[0]);
    default:
      return true;
  }
}

function compareRows(left: AppwriteTaskRow, right: AppwriteTaskRow, queries: Query[]) {
  for (const { method, attribute } of queries) {
    if (!attribute || (method !== "orderAsc" && method !== "orderDesc")) continue;
    const a = String(left[attribute] ?? "");
    const b = String(right[attribute] ?? "");
    if (a !== b) return (a < b ? -1 : 1) * (method === "orderAsc" ? 1 : -1);
  }
  return left.$id < right.$id ? -1 : left.$id === right.$id ? 0 : 1;
}
