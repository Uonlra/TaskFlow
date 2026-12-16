import type { AppwriteTaskRow } from "@/shared/lib/appwrite/schemas/task-row.schema";

type Query = { method: string; attribute?: string; values?: string[] };

// In-memory TablesDB boundary for the sync tests. All routing, row mapping,
// transaction logic, request serialization and SQLite code run unmocked.
export class SyncAppwrite {
  readonly rows = new Map<string, AppwriteTaskRow>();
  readonly scans: number[] = [];
  private readonly transactions = new Map<string, Map<string, AppwriteTaskRow>>();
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
      const value = (method: string) => queries.find((query) => query.method === method)?.values?.[0];
      const since = value("greaterThanEqual");
      const cursor = value("cursorAfter");
      if (cursor && this.failNextPage) {
        this.failNextPage = false;
        return reply({ message: "分页中断" }, 503);
      }
      const latest = queries.some((query) => query.method === "orderDesc" && query.attribute === "$updatedAt");
      const rows = [...this.rows.values()]
        .filter((row) => (!since || row.$updatedAt >= since) && (!cursor || row.$id > cursor))
        .sort((a, b) => (latest ? b.$updatedAt.localeCompare(a.$updatedAt) : a.$id < b.$id ? -1 : 1))
        .slice(0, Number(value("limit")));
      if (!latest) this.scans.push(rows.length);
      return reply({ rows });
    }
    if (!path.startsWith(rowsPath)) throw new Error("Unexpected Appwrite path: " + path);
    const id = body.rowId ?? path.split("/").at(-1);
    const target = body.transactionId ? this.transactions.get(body.transactionId)! : this.rows;
    const current = target.get(id) ?? this.rows.get(id);
    if (init.method === "POST" && current) return reply({}, 409);
    if (init.method !== "POST" && !current) return reply({}, 404);
    if (init.method === "GET") return reply(current);
    const now = new Date(++this.clock).toISOString();
    const row = { $id: id, $createdAt: now, ...current, ...body.data, $updatedAt: now };
    target.set(id, row);
    if (target === this.rows) this.writes++;
    return reply(row);
  }
}
