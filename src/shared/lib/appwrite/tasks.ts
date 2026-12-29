import "server-only";
import { sameTaskContent } from "@/features/tasks/sync/task-sync-merge";
import {
  sameTaskBackupContent,
  type TaskBackupRecord,
  type TaskRestoreStatus,
} from "@/features/tasks/utils/task-backup";
import { TaskEvolutionError } from "@/features/tasks/domain/task-evolution";
import {
  assertOrdinaryTaskEdit,
  mergeOrdinaryTaskEdit,
  executeTaskEvolution,
  transferTaskBranch,
  newTransferredTasks,
  buildTransferredTask,
  readTaskEvolutionJson,
  restoreTaskEvolution,
  parseTaskEvolution,
  assertEvolutionExtension,
  assertTaskEvolutionProjection,
} from "@/features/tasks/domain/task-evolution-storage";
import { mutateTaskTransaction, createTaskTransaction } from "./task-transaction";
import type { TaskEvolution } from "@/features/tasks/types/task-evolution.types";
import { taskEvolutionCommandSchema } from "@/features/tasks/schemas/task-evolution-schema";

import { z } from "zod";
import type { NextRequest } from "next/server";

import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { Task } from "@/features/tasks/types/task.types";
import type { TaskFilters } from "@/features/tasks/types/task-filters";
import type { DashboardAnalyticsRange } from "@/features/tasks/utils/task-analytics";
import { addTaskDays, formatTaskDateParam, startOfTaskDay } from "@/features/tasks/utils/task-date-filters";
import { TASK_PRIORITIES } from "@/features/tasks/types/task-values";
import {
  DEFAULT_TASK_FILTERS,
  DEFAULT_TASK_PAGE_SIZE,
  buildTaskListConditions,
  filterTaskList,
  getTaskListDay,
  getTaskPageBounds,
  normalizeTaskPageSize,
  taskListTextMatcher,
  type TaskListCondition,
  type TaskPageResult,
} from "@/features/tasks/utils/task-list-query";
import { appwriteDatabaseId, appwriteTasksTableId, hasAppwriteDatabaseEnv } from "@/shared/lib/appwrite/env";
import { AppwriteRequestError } from "@/shared/lib/appwrite/request";
import { appwriteFetch } from "@/shared/lib/appwrite/request";
import {
  appwriteRowsListSchema,
  appwriteTaskRowSchema,
  appwriteTaskSearchRowSchema,
  appwriteTaskSummaryRowSchema,
  type AppwriteRowsList,
  type AppwriteTaskRow,
  type AppwriteTaskSummaryRow,
} from "@/shared/lib/appwrite/schemas/task-row.schema";

const CALENDAR_QUERY_LIMIT = 5000;

export async function listTasks(sessionSecret: string, request?: NextRequest) {
  const tasks: Task[] = [];
  let cursor: string | undefined;
  do {
    const page = await listSyncTasksPage(sessionSecret, request, cursor, false);
    tasks.push(...page.tasks);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return tasks;
}

// Capture a lower bound for the next pull before scanning by immutable ID.
// A row updated behind the cursor will be read on the next inclusive scan.
export async function getSyncWatermark(sessionSecret: string, request: NextRequest) {
  const result = await appwriteTaskRequest(
    "",
    {
      sessionSecret,
      request,
      includeDeleted: true,
      searchParams: { queries: [querySelect(["$updatedAt"]), queryOrderDesc("$updatedAt"), queryLimit(1)] },
    },
    z.object({ rows: z.array(z.object({ $updatedAt: z.string() })) }),
  );
  return result.rows[0]?.$updatedAt ?? null;
}

export async function listSyncTasksPage(
  sessionSecret: string,
  request?: NextRequest,
  cursor?: string,
  includeDeleted = true,
  since?: string,
) {
  const payload = await appwriteTaskRequest<AppwriteRowsList>(
    "",
    {
      sessionSecret,
      request,
      includeDeleted,
      searchParams: {
        queries: [
          queryOrderAsc("$id"),
          ...(since ? [queryGreaterThanEqual("$updatedAt", since)] : []),
          queryLimit(100),
          ...(cursor ? [buildQuery("cursorAfter", undefined, cursor)] : []),
        ],
      },
    },
    appwriteRowsListSchema,
  );
  const rows = payload.rows;
  return { tasks: rows.map(mapTaskRow), nextCursor: rows.length === 100 ? rows.at(-1)!.$id : null };
}

// Bound the number of full Appwrite snapshots read at once. The sync API further
// limits its own response by bytes and resumes from the last row it actually sent.
const SYNC_ROW_WINDOW = 24;
const syncRowsSchema = z.object({ rows: z.array(z.object({ $id: z.string().min(1) }).passthrough()) });

export async function readSyncTaskRows(sessionSecret: string, request: NextRequest, cursor?: string, since?: string) {
  const { rows } = await appwriteTaskRequest(
    "",
    {
      sessionSecret,
      request,
      includeDeleted: true,
      searchParams: {
        queries: [
          queryOrderAsc("$id"),
          ...(since ? [queryGreaterThanEqual("$updatedAt", since)] : []),
          queryLimit(SYNC_ROW_WINDOW),
          ...(cursor ? [buildQuery("cursorAfter", undefined, cursor)] : []),
        ],
      },
    },
    syncRowsSchema,
  );
  return { rows, hasMore: rows.length === SYNC_ROW_WINDOW };
}

export async function readSyncTaskRow(sessionSecret: string, request: NextRequest, taskId: string): Promise<unknown> {
  return appwriteTaskRequest("/" + encodeURIComponent(taskId), { sessionSecret, request, includeDeleted: true });
}

const DASHBOARD_QUERY_LIMIT = 5000;
const DASHBOARD_SELECT_FIELDS = [
  "$id",
  "$createdAt",
  "$updatedAt",
  "title",
  "taskName",
  "description",
  "status",
  "priority",
  "tags",
  "dueDate",
  "completedAt",
  "syncClientUpdatedAt",
];

export async function listTasksForDashboard(
  sessionSecret: string,
  range: DashboardAnalyticsRange,
  request?: NextRequest,
) {
  const scopeQueries = range === "all" ? [] : buildDashboardRangeQueries(range);
  const [scopedPayload, pacePayload, anyTaskPayload] = await Promise.all([
    appwriteTaskRequest<AppwriteRowsList>(
      "",
      {
        sessionSecret,
        request,
        searchParams: {
          queries: [...scopeQueries, querySelect(DASHBOARD_SELECT_FIELDS), queryLimit(DASHBOARD_QUERY_LIMIT)],
        },
      },
      appwriteRowsListSchema,
    ),
    appwriteTaskRequest<AppwriteRowsList>(
      "",
      {
        sessionSecret,
        request,
        searchParams: {
          queries: [
            ...buildDashboardPaceQueries(),
            querySelect(DASHBOARD_SELECT_FIELDS),
            queryLimit(DASHBOARD_QUERY_LIMIT),
          ],
        },
      },
      appwriteRowsListSchema,
    ),
    appwriteTaskRequest<AppwriteRowsList>(
      "",
      {
        sessionSecret,
        request,
        searchParams: { queries: [queryLimit(1)] },
      },
      appwriteRowsListSchema,
    ),
  ]);

  return {
    tasks: (scopedPayload.rows ?? []).map(mapTaskRow),
    paceTasks: (pacePayload.rows ?? []).map(mapTaskRow),
    hasAnyTasks: getRowsTotal(anyTaskPayload) > 0,
  };
}

export async function getDashboardEvolutionFlags(sessionSecret: string, taskIds: string[], request?: NextRequest) {
  if (!taskIds.length) return new Map<string, boolean>();

  // Read only the visible priority tasks so the aggregate queries stay lightweight.
  const { rows } = await appwriteTaskRequest<AppwriteRowsList>(
    "",
    {
      sessionSecret,
      request,
      searchParams: {
        queries: [JSON.stringify({ method: "equal", attribute: "$id", values: taskIds }), queryLimit(taskIds.length)],
      },
    },
    appwriteRowsListSchema,
  );

  return new Map(rows.map((row) => [row.$id, row.evolutionJson != null]));
}

function buildDashboardRangeQueries(range: Exclude<DashboardAnalyticsRange, "all">) {
  const start = startOfTaskDay(new Date());
  const end = addTaskDays(start, range === "today" ? 1 : 7);
  const timestampFields = ["$createdAt", "$updatedAt", "completedAt"];
  const timestampQueries = timestampFields.map((field) =>
    buildDateRangeQuery(field, start.toISOString(), end.toISOString()),
  );
  const dueQueries = buildDateRangeQuery(
    "dueDate",
    toAppwriteDateTime(formatTaskDateParam(start)) as string,
    toAppwriteDateTime(formatTaskDateParam(end)) as string,
  );

  return [queryOr([...timestampQueries, dueQueries])];
}

function buildDateRangeQuery(attribute: string, from: string, to: string) {
  return queryAnd([queryGreaterThanEqual(attribute, from), queryLessThan(attribute, to)]);
}

function buildDashboardPaceQueries() {
  const today = startOfTaskDay(new Date());
  const tomorrow = addTaskDays(today, 1);
  const todayStart = today.toISOString();
  const tomorrowStart = tomorrow.toISOString();
  const todayDue = toAppwriteDateTime(formatTaskDateParam(today)) as string;
  const tomorrowDue = toAppwriteDateTime(formatTaskDateParam(tomorrow)) as string;

  return [
    queryOr([
      queryAnd([
        queryEqual("status", "done"),
        queryGreaterThanEqual("completedAt", todayStart),
        queryLessThan("completedAt", tomorrowStart),
      ]),
      queryEqual("status", "in_progress"),
      queryAnd([queryNotEqual("status", "done"), queryLessThan("dueDate", todayDue)]),
      queryAnd([
        queryNotEqual("status", "done"),
        queryGreaterThanEqual("dueDate", todayDue),
        queryLessThan("dueDate", tomorrowDue),
      ]),
    ]),
  ];
}

const TASK_SEARCH_FIELDS = Object.keys(appwriteTaskSearchRowSchema.shape);
const TASK_PAGE_FIELDS = Object.keys(appwriteTaskSummaryRowSchema.shape);
const TASK_SEARCH_BATCH = 50;
const DIRECT_TASK_OFFSET_LIMIT = 10_000;
const taskIdSchema = appwriteTaskRowSchema.pick({ $id: true });
const taskListRowsSchema = z.object({
  rows: z.array(z.unknown()),
  total: z.number().int().nonnegative().optional(),
});
const taskIdRowsSchema = taskListRowsSchema.extend({ rows: z.array(taskIdSchema) });

type TaskPageRead = Omit<TaskPageResult, "pageSize" | "categoryCounts">;

export async function listTasksPage(
  sessionSecret: string,
  filters: TaskFilters,
  page = 1,
  pageSize = DEFAULT_TASK_PAGE_SIZE,
  request?: NextRequest,
  asOf = getTaskListDay(),
): Promise<TaskPageResult> {
  const size = normalizeTaskPageSize(pageSize);
  const hasTextFilter = Boolean(filters.query.trim() || filters.tag.trim());
  const [categoryCounts, result] = await Promise.all([
    getTaskCategoryCounts(sessionSecret, asOf, request),
    hasTextFilter
      ? readTaskTextPage(sessionSecret, filters, asOf, page, size, request)
      : readTaskQueryPage(sessionSecret, buildTaskPageQueryGroups(filters, asOf), page, size, request),
  ]);
  const evolutionIds = await getTaskListEvolutionIds(sessionSecret, result.tasks, request);
  return {
    ...result,
    tasks: result.tasks.map((task) => (evolutionIds.has(task.id) ? { ...task, hasEvolution: true } : task)),
    pageSize: size,
    categoryCounts,
  };
}

function buildTaskConditionQuery(condition: TaskListCondition): string {
  if ("status" in condition) {
    return condition.status === "active" ? queryNotEqual("status", "done") : queryEqual("status", condition.status);
  }
  if ("priority" in condition) return queryEqual("priority", condition.priority);
  if ("any" in condition) return queryOr(condition.any.map(buildTaskConditionQuery));
  const { from, to } = condition.deadline;
  const bounds = [];
  if (from) bounds.push(queryGreaterThanEqual("dueDate", `${from}T00:00:00.000Z`));
  if (to) bounds.push(queryLessThan("dueDate", `${to}T00:00:00.000Z`));
  if (bounds.length === 2) return queryAnd(bounds);
  return bounds[0] ?? queryIsNotNull("dueDate");
}

// Groups are disjoint and already in their display order. Paging can skip whole groups.
export function buildTaskPageQueryGroups(filters: TaskFilters, asOf = getTaskListDay()): string[][] {
  const conditions = buildTaskListConditions(filters, asOf);
  const base = conditions.map(buildTaskConditionQuery);
  const newest = [queryOrderDesc("$createdAt"), queryOrderAsc("$id")];

  switch (filters.sort) {
    case "created_asc":
      return [[...base, queryOrderAsc("$createdAt"), queryOrderAsc("$id")]];
    case "created_desc":
      return [[...base, ...newest]];
    case "updated_desc":
      return [[...base, queryOrderDesc("$updatedAt"), queryOrderAsc("$id")]];
    case "priority_desc":
      return filters.priority === "all"
        ? [...TASK_PRIORITIES].reverse().map((priority) => [...base, queryEqual("priority", priority), ...newest])
        : [[...base, ...newest]];
    case "due_asc": {
      if (filters.status === "done") return [[...base, ...newest]];
      const active = queryNotEqual("status", "done");
      const dated = [...base, active, queryIsNotNull("dueDate"), queryOrderAsc("dueDate"), ...newest];
      if (filters.status !== "all" && conditions.some((condition) => "deadline" in condition)) return [dated];
      const undated = buildQuery("isNull", "dueDate");
      const withoutRankedDeadline =
        filters.status === "all" ? queryOr([queryEqual("status", "done"), undated]) : undated;
      return [dated, [...base, withoutRankedDeadline, ...newest]];
    }
  }
}

const planningRowSchema = appwriteTaskRowSchema.pick({
  $id: true,
  title: true,
  taskName: true,
  status: true,
  priority: true,
  dueDate: true,
  plannedDate: true,
});

// The assistant's picker and planning prompt need neither category counts nor task history.
export async function listPlanningTasks(
  sessionSecret: string,
  options: {
    activeOnly: boolean;
    search?: string;
    offset: number;
    limit: number;
    ids?: string[];
    dueBefore?: string;
    plannedOrDueOn?: string;
    priority?: Task["priority"];
  },
  request?: Request,
) {
  const queries = [querySelect(Object.keys(planningRowSchema.shape))];
  if (options.ids) {
    if (!options.ids.length) return { tasks: [], total: 0 };
    queries.push(queryTaskIds(options.ids));
  }
  if (options.activeOnly) queries.push(queryNotEqual("status", "done"));
  if (options.priority) queries.push(queryEqual("priority", options.priority));
  if (options.dueBefore) queries.push(queryLessThan("dueDate", `${options.dueBefore}T00:00:00.000Z`));
  if (options.plannedOrDueOn) {
    const day = `${options.plannedOrDueOn}T00:00:00.000Z`;
    queries.push(queryOr([queryEqual("plannedDate", day), queryEqual("dueDate", day)]));
  }
  if (options.search) queries.push(buildQuery("contains", "title", options.search));
  queries.push(
    options.activeOnly ? queryOrderAsc("dueDate") : queryOrderDesc("$updatedAt"),
    queryOrderAsc("$id"),
    queryOffset(options.offset),
    queryLimit(options.limit),
  );
  const result = await appwriteTaskRequest(
    "",
    { sessionSecret, request, searchParams: { queries, ...(options.ids && { total: false }) } },
    appwriteRowsListSchema.extend({ rows: z.array(planningRowSchema) }),
  );
  const tasks = result.rows.map((row) => ({
    id: row.$id,
    title: row.title || row.taskName || "",
    status: row.status,
    priority: row.priority,
    dueDate: normalizeDateOnly(row.dueDate),
    plannedDate: normalizeDateOnly(row.plannedDate),
  }));
  return { tasks, total: result.total ?? tasks.length };
}

async function readTaskQueryPage(
  sessionSecret: string,
  groups: string[][],
  page: number,
  size: number,
  request?: NextRequest,
): Promise<TaskPageRead> {
  const offset = (page - 1) * size;
  if (groups.length === 1 && Number.isSafeInteger(offset) && offset >= 0 && offset <= DIRECT_TASK_OFFSET_LIMIT) {
    const queries = groups[0];
    let payload = await fetchTaskPage(sessionSecret, [...queries, queryOffset(offset), queryLimit(size)], request);
    const total = getRowsTotal(payload);
    const bounds = getTaskPageBounds(total, page, size);
    if (total && bounds.start !== offset) {
      payload = await fetchTaskPage(
        sessionSecret,
        [...queries, queryOffset(bounds.start), queryLimit(size)],
        request,
        false,
      );
    }
    return { ...readTaskSummaries(payload.rows), total, page: bounds.page, hasNext: bounds.hasNext };
  }

  const totals = await Promise.all(groups.map((queries) => countTaskRows(sessionSecret, queries, request)));
  const total = totals.reduce((sum, count) => sum + count, 0);
  const { page: safePage, start, hasNext } = getTaskPageBounds(total, page, size);
  let skip = start;
  let remaining = size;
  const requests: ReturnType<typeof fetchTaskPage>[] = [];

  for (let index = 0; index < groups.length && remaining > 0; index++) {
    const count = totals[index];
    if (skip >= count) {
      skip -= count;
      continue;
    }
    const limit = Math.min(remaining, count - skip);
    requests.push(
      fetchTaskPage(sessionSecret, [...groups[index], queryOffset(skip), queryLimit(limit)], request, false),
    );
    remaining -= limit;
    skip = 0;
  }

  const pages = await Promise.all(requests);
  return { ...readTaskSummaries(pages.flatMap((data) => data.rows)), total, page: safePage, hasNext };
}

async function readTaskTextPage(
  sessionSecret: string,
  filters: TaskFilters,
  asOf: string,
  page: number,
  size: number,
  request?: NextRequest,
): Promise<TaskPageRead> {
  // Appwrite searches whole tokens and compares arrays by element. Use the
  // shared substring matcher on lightweight candidates to retain short/CJK queries and partial tags.
  const base = buildTaskListConditions(filters, asOf).map(buildTaskConditionQuery);
  const matchesText = taskListTextMatcher(filters);
  const candidates: Task[] = [];
  let cursor: string | undefined;
  let hasUnavailableTasks: true | undefined;
  do {
    request?.signal.throwIfAborted();
    const { rows } = await appwriteTaskRequest(
      "",
      {
        sessionSecret,
        request,
        searchParams: {
          total: false,
          queries: [
            ...base,
            querySelect(TASK_SEARCH_FIELDS),
            queryOrderAsc("$id"),
            queryLimit(TASK_SEARCH_BATCH),
            ...(cursor ? [buildQuery("cursorAfter", undefined, cursor)] : []),
          ],
        },
      },
      taskListRowsSchema,
    );
    const summaries = readTaskSummaries(rows, appwriteTaskSearchRowSchema);
    hasUnavailableTasks ||= summaries.hasUnavailableTasks;
    candidates.push(...summaries.tasks.filter(matchesText));
    const lastId = taskIdSchema.safeParse(rows.at(-1));
    cursor = rows.length === TASK_SEARCH_BATCH && lastId.success ? lastId.data.$id : undefined;
  } while (cursor);

  const matches = filterTaskList(candidates, filters, asOf);
  const total = matches.length;
  const { page: safePage, start, hasNext } = getTaskPageBounds(total, page, size);
  const visible = matches.slice(start, start + size);
  const hydrated = new Map<string, Task>();

  for (let index = 0; index < visible.length; index += TASK_SEARCH_BATCH) {
    const ids = visible.slice(index, index + TASK_SEARCH_BATCH).map(({ id }) => id);
    const { rows } = await fetchTaskPage(sessionSecret, [queryTaskIds(ids), queryLimit(ids.length)], request, false);
    const summaries = readTaskSummaries(rows);
    hasUnavailableTasks ||= summaries.hasUnavailableTasks;
    summaries.tasks.forEach((task) => hydrated.set(task.id, task));
  }

  return {
    tasks: visible.flatMap(({ id }) => hydrated.get(id) ?? []),
    total,
    page: safePage,
    hasNext,
    ...(hasUnavailableTasks && { hasUnavailableTasks }),
  };
}

function readTaskSummaries(
  rows: unknown[],
  schema: z.ZodType<AppwriteTaskSummaryRow> = appwriteTaskSummaryRowSchema,
): Pick<TaskPageResult, "tasks" | "hasUnavailableTasks"> {
  const tasks: Task[] = [];
  for (const row of rows) {
    const parsed = schema.safeParse(row);
    if (parsed.success) {
      tasks.push(mapTaskSummaryRow(parsed.data));
    } else {
      console.warn("[tasks] Invalid Appwrite list row", {
        id: taskIdSchema.safeParse(row).data?.$id,
        fields: parsed.error.issues.map(({ path }) => path.join(".")),
      });
    }
  }
  return { tasks, ...(tasks.length < rows.length && { hasUnavailableTasks: true }) };
}

function fetchTaskPage(sessionSecret: string, queries: string[], request?: NextRequest, total = true) {
  return appwriteTaskRequest(
    "",
    {
      sessionSecret,
      request,
      searchParams: { total, queries: [...queries, querySelect(TASK_PAGE_FIELDS)] },
    },
    taskListRowsSchema,
  );
}

async function getTaskListEvolutionIds(sessionSecret: string, tasks: Task[], request?: NextRequest) {
  const pages = [];
  for (let index = 0; index < tasks.length; index += TASK_SEARCH_BATCH) {
    const ids = tasks.slice(index, index + TASK_SEARCH_BATCH).map(({ id }) => id);
    pages.push(
      appwriteTaskRequest(
        "",
        {
          sessionSecret,
          request,
          searchParams: {
            total: false,
            queries: [queryTaskIds(ids), queryIsNotNull("evolutionJson"), querySelect(["$id"]), queryLimit(ids.length)],
          },
        },
        taskIdRowsSchema,
      ),
    );
  }
  return new Set((await Promise.all(pages)).flatMap(({ rows }) => rows.map(({ $id }) => $id)));
}

function queryTaskIds(ids: string[]) {
  return JSON.stringify({ method: "equal", attribute: "$id", values: ids });
}

async function getTaskCategoryCounts(sessionSecret: string, asOf: string, request?: NextRequest) {
  const nearQueries = buildTaskListConditions({ ...DEFAULT_TASK_FILTERS, due: "near" }, asOf).map(
    buildTaskConditionQuery,
  );
  const [all, done, activeHigh, near] = await Promise.all([
    countTaskRows(sessionSecret, [], request),
    countTaskRows(sessionSecret, [queryEqual("status", "done")], request),
    countTaskRows(sessionSecret, [queryNotEqual("status", "done"), queryEqual("priority", "high")], request),
    countTaskRows(sessionSecret, nearQueries, request),
  ]);

  return { all, active: Math.max(0, all - done), done, near, activeHigh };
}

async function countTaskRows(sessionSecret: string, queries: string[], request?: NextRequest) {
  const payload = await appwriteTaskRequest(
    "",
    {
      sessionSecret,
      request,
      searchParams: { queries: [...queries, querySelect(["$id"]), queryLimit(1)] },
    },
    taskIdRowsSchema,
  );
  return getRowsTotal(payload);
}

function getRowsTotal(payload: { total?: number; rows: unknown[] }) {
  return payload.total ?? payload.rows.length;
}

export async function listTasksByDueRange(
  sessionSecret: string,
  range: { from?: string; to?: string; all?: boolean; calendarFrom?: string; calendarTo?: string },
  request?: NextRequest,
) {
  const dueQueries = [queryIsNotNull("dueDate")];
  const today = startOfTaskDay(new Date());
  const todayDue = toAppwriteDateTime(formatTaskDateParam(today)) as string;
  const nearEndDue = toAppwriteDateTime(formatTaskDateParam(addTaskDays(today, 4))) as string;

  if (!range.all && range.from) {
    dueQueries.push(queryGreaterThanEqual("dueDate", toAppwriteDateTime(range.from) as string));
  }

  if (!range.all && range.to) {
    dueQueries.push(queryLessThan("dueDate", toAppwriteDateTime(range.to) as string));
  }

  dueQueries.push(queryOrderAsc("dueDate"), queryLimit(CALENDAR_QUERY_LIMIT));
  async function readCalendarRows() {
    if (!range.from || !range.to || !range.calendarFrom || !range.calendarTo) {
      return appwriteTaskRequest<AppwriteRowsList>(
        "",
        { sessionSecret, request, searchParams: { queries: dueQueries } },
        appwriteRowsListSchema,
      );
    }
    const periods = [
      [range.from, range.to],
      [range.calendarFrom, range.calendarTo],
    ];
    const dates = queryOr(
      periods.flatMap(([from, to]) =>
        ["plannedDate", "dueDate"].map((field) =>
          buildDateRangeQuery(field, toAppwriteDateTime(from)!, toAppwriteDateTime(to)!),
        ),
      ),
    );
    const rows: AppwriteTaskRow[] = [];
    let cursor: string | undefined;
    do {
      const queries = [dates, queryOrderAsc("$id"), queryLimit(100)];
      if (cursor) queries.push(buildQuery("cursorAfter", undefined, cursor));
      const page = await appwriteTaskRequest<AppwriteRowsList>(
        "",
        { sessionSecret, request, searchParams: { queries } },
        appwriteRowsListSchema,
      );
      rows.push(...page.rows);
      cursor = page.rows.length === 100 ? page.rows.at(-1)?.$id : undefined;
    } while (cursor);
    return { rows };
  }

  const [duePayload, anyTaskPayload, overdueCount, nearDueCount] = await Promise.all([
    readCalendarRows(),
    appwriteTaskRequest<AppwriteRowsList>(
      "",
      {
        sessionSecret,
        request,
        searchParams: { queries: [queryLimit(1)] },
      },
      appwriteRowsListSchema,
    ),
    countTaskRows(
      sessionSecret,
      [queryIsNotNull("dueDate"), queryNotEqual("status", "done"), queryLessThan("dueDate", todayDue)],
      request,
    ),
    countTaskRows(
      sessionSecret,
      [
        queryIsNotNull("dueDate"),
        queryNotEqual("status", "done"),
        queryGreaterThanEqual("dueDate", todayDue),
        queryLessThan("dueDate", nearEndDue),
      ],
      request,
    ),
  ]);

  return {
    tasks: (duePayload.rows ?? []).map(mapTaskRow),
    hasAnyTasks: (anyTaskPayload.total ?? anyTaskPayload.rows?.length ?? 0) > 0,
    attention: { overdueCount, nearDueCount },
  };
}

export async function createTask(
  sessionSecret: string,
  userId: string,
  input: TaskFormValues,
  request?: NextRequest,
  taskId?: string,
  syncClientUpdatedAt?: string,
  deletedAt?: string,
) {
  const rowId = taskId || crypto.randomUUID();
  if (input.evolution) {
    const evolution = parseTaskEvolution(input.evolution);
    if (evolution.goal.objective !== input.title || evolution.status !== input.status)
      throw new AppwriteRequestError(400, "任务投影与历史不一致。");
  }
  const taskKey = Date.now();
  const restored = input.evolution ? restoreTaskEvolution(input.evolution, rowId) : undefined;
  if (restored?.origin && restored.detachedTaskLinksThrough === undefined)
    await validateTaskOrigin(sessionSecret, restored, request);
  if (restored && newTransferredTasks(restored).length) {
    return createTaskTransaction(sessionSecret, request, async (transactionId) => {
      const task = await createTaskRowInTransaction(
        sessionSecret,
        userId,
        { ...input, evolution: restored },
        rowId,
        transactionId,
        request,
        syncClientUpdatedAt,
        deletedAt,
      );
      await stageTransferredTasks(sessionSecret, userId, restored, undefined, transactionId, request);
      return task;
    });
  }
  const row = await appwriteTaskRequest<AppwriteTaskRow>(
    "",
    {
      method: "POST",
      sessionSecret,
      request,
      body: {
        rowId,
        data: {
          ...buildTaskData(input, taskKey, syncClientUpdatedAt),
          deletedAt: deletedAt ?? null,
          ...(input.evolution ? { evolutionJson: JSON.stringify(restoreTaskEvolution(input.evolution, rowId)) } : {}),
        },
        permissions: buildTaskPermissions(userId),
      },
    },
    appwriteTaskRowSchema,
  );

  return mapTaskRow(row);
}

export async function restoreTaskBackup(
  sessionSecret: string,
  userId: string,
  backup: TaskBackupRecord,
  request: NextRequest,
  deleting = false,
): Promise<{ status: TaskRestoreStatus; task?: Task }> {
  try {
    const row = await appwriteTaskRequest(
      "",
      {
        method: "POST",
        useAdminKey: true,
        request,
        body: {
          rowId: backup.id,
          permissions: buildTaskPermissions(userId),
          data: {
            ...buildTaskData({ ...backup, tags: undefined }, Date.now()),
            $createdAt: backup.createdAt,
            tags: backup.tags,
            searchText: buildTaskSearchText(backup.title, backup.description, backup.tags),
            completedAt: backup.completedAt ?? null,
            deletedAt: deleting ? new Date().toISOString() : null,
            ...(backup.evolution ? { evolutionJson: JSON.stringify(backup.evolution) } : {}),
          },
        },
      },
      appwriteTaskRowSchema,
    );
    return { status: "restored", task: mapTaskRow(row) };
  } catch (error) {
    if (!(error instanceof AppwriteRequestError && error.status === 409)) throw error;
  }

  // Appwrite row IDs are table-wide. Only the caller's session can inspect an existing row.
  try {
    const existing = await getTask(sessionSecret, backup.id, request, true);
    if (!existing || !sameTaskBackupContent(existing, backup)) return { status: "conflict" };
    if (Boolean(existing.deletedAt) === deleting) return { status: "unchanged", task: existing };
    if (deleting) return { status: "conflict" };

    let status: TaskRestoreStatus = "conflict";
    const row = await mutateTaskTransaction(sessionSecret, backup.id, request, (raw) => {
      const current = mapTaskRow(raw);
      if (!sameTaskBackupContent(current, backup)) return null;
      status = current.deletedAt ? "restored" : "unchanged";
      return current.deletedAt ? { deletedAt: null, syncClientUpdatedAt: null } : null;
    });
    return { status, task: mapTaskRow(row) };
  } catch (error) {
    if (error instanceof AppwriteRequestError && (error.status === 403 || error.status === 404))
      return { status: "conflict" };
    throw error;
  }
}

function assertSyncVersion(current: Task, expected?: Task) {
  if (expected && (current.updatedAt !== expected.updatedAt || !sameTaskContent(current, expected)))
    throw new TaskEvolutionError("conflict", "云端任务已有修改，请重新核对。");
}

export async function updateTask(
  sessionSecret: string,
  taskId: string,
  values: TaskFormValues,
  request?: NextRequest,
  syncClientUpdatedAt?: string,
  syncUserId?: string,
  expectedVersion?: Task,
) {
  const row = await mutateTaskTransaction(sessionSecret, taskId, request, async (raw, transactionId) => {
    const current = mapTaskRow(raw);
    assertSyncVersion(current, expectedVersion);
    if (current.deletedAt && !syncClientUpdatedAt) throw new AppwriteRequestError(404, "任务不存在。");
    if (!syncClientUpdatedAt && values.evolution) throw new AppwriteRequestError(400, "请使用演进操作更新历史。");
    const input = syncClientUpdatedAt ? values : mergeOrdinaryTaskEdit(current, values);
    if (syncClientUpdatedAt) {
      if (input.evolution) {
        const incoming = parseTaskEvolution(input.evolution, taskId);
        if (incoming.goal.objective !== input.title || incoming.status !== input.status)
          throw new AppwriteRequestError(400, "任务投影与历史不一致。");
      }
      assertEvolutionExtension(current.evolution, input.evolution);
      const remoteTime = Date.parse(current.syncClientUpdatedAt ?? current.updatedAt ?? "");
      if (remoteTime >= Date.parse(syncClientUpdatedAt)) {
        if (input.evolution && input.evolution.revision > (current.evolution?.revision ?? -1)) {
          throw new TaskEvolutionError("conflict", "云端任务已有修改，已保留本地探索记录。");
        }
        return null;
      }
    } else {
      assertOrdinaryTaskEdit(current, input);
    }
    if (syncClientUpdatedAt && input.evolution?.origin && input.evolution.detachedTaskLinksThrough === undefined)
      await validateTaskOrigin(sessionSecret, input.evolution, request);
    if (syncClientUpdatedAt && input.evolution)
      await stageTransferredTasks(
        sessionSecret,
        syncUserId,
        input.evolution,
        current.evolution,
        transactionId,
        request,
      );
    return {
      ...buildTaskData(input, undefined, syncClientUpdatedAt),
      completedAt: input.status === "done" ? (current.completedAt ?? new Date().toISOString()) : null,
      ...(syncClientUpdatedAt && input.evolution ? { evolutionJson: JSON.stringify(input.evolution) } : {}),
    };
  });
  return mapTaskRow(row);
}

export async function executeTaskEvolutionRemote(
  sessionSecret: string,
  taskId: string,
  command: unknown,
  request?: NextRequest,
) {
  return mapTaskRow(
    await mutateTaskTransaction(sessionSecret, taskId, request, (row) => {
      const current = mapTaskRow(row);
      const next = executeTaskEvolution(current, command, new Date().toISOString());
      if (next === current) return null;
      return {
        title: next.title,
        taskName: next.title,
        status: next.status,
        completedAt: next.completedAt ?? null,
        searchText: buildTaskSearchText(next.title, next.description, next.tags),
        evolutionJson: JSON.stringify(next.evolution),
        syncClientUpdatedAt: null,
      };
    }),
  );
}

export async function transferTaskBranchRemote(
  sessionSecret: string,
  userId: string,
  taskId: string,
  command: unknown,
  request?: NextRequest,
) {
  const parsed = taskEvolutionCommandSchema.parse(command);
  if (parsed.action.type !== "transfer_branch") throw new TaskEvolutionError("invalid", "分支转出操作不正确。");
  let created: Task | null = null;
  const row = await mutateTaskTransaction(sessionSecret, taskId, request, async (raw, transactionId) => {
    const current = mapTaskRow(raw);
    const result = transferTaskBranch(current, parsed, new Date().toISOString());
    if (!result.task) return null;
    created = result.task;
    await createTaskRowInTransaction(
      sessionSecret,
      userId,
      taskForm(result.task),
      result.task.id,
      transactionId,
      request,
      result.task.updatedAt,
    );
    return { evolutionJson: JSON.stringify(result.source.evolution), syncClientUpdatedAt: null };
  });
  if (!created) {
    try {
      created = await getTask(sessionSecret, parsed.action.targetTaskId, request);
    } catch (error) {
      if (!(error instanceof AppwriteRequestError && error.status === 404)) throw error;
    }
  }
  return { source: mapTaskRow(row), task: created };
}

function taskForm(task: Task): TaskFormValues {
  return {
    title: task.title,
    description: task.description,
    priority: task.priority,
    status: task.status,
    tags: task.tags.join(", "),
    dueDate: task.dueDate ?? "",
    plannedDate: task.plannedDate,
    evolution: task.evolution,
  };
}

async function createTaskRowInTransaction(
  sessionSecret: string,
  userId: string,
  input: TaskFormValues,
  id: string,
  transactionId: string,
  request?: NextRequest,
  syncClientUpdatedAt?: string,
  deletedAt?: string,
) {
  const row = await appwriteTaskRequest<AppwriteTaskRow>(
    "",
    {
      method: "POST",
      sessionSecret,
      request,
      body: {
        transactionId,
        rowId: id,
        permissions: buildTaskPermissions(userId),
        data: {
          ...buildTaskData(input, Date.now(), syncClientUpdatedAt),
          deletedAt: deletedAt ?? null,
          ...(input.evolution ? { evolutionJson: JSON.stringify(input.evolution) } : {}),
        },
      },
    },
    appwriteTaskRowSchema,
  );
  return mapTaskRow(row);
}

async function stageTransferredTasks(
  sessionSecret: string,
  userId: string | undefined,
  incoming: TaskEvolution,
  current: TaskEvolution | undefined,
  transactionId: string,
  request?: NextRequest,
) {
  for (const task of newTransferredTasks(incoming, current)) {
    if (!userId) throw new TaskEvolutionError("invalid", "转出同步缺少账户标识。");
    let existing: Task | null = null;
    try {
      existing = await getTask(sessionSecret, task.id, request, true);
    } catch (error) {
      if (!(error instanceof AppwriteRequestError && error.status === 404)) throw error;
    }
    if (existing) {
      assertEvolutionExtension(task.evolution, existing.evolution);
    } else {
      await createTaskRowInTransaction(
        sessionSecret,
        userId,
        taskForm(task),
        task.id,
        transactionId,
        request,
        task.updatedAt,
      );
    }
  }
}

export async function validateTaskOrigin(sessionSecret: string, state: TaskEvolution, request?: NextRequest) {
  const origin = state.origin!;
  const source = await getTask(sessionSecret, origin.taskId, request, true);
  if (!source.evolution) throw new TaskEvolutionError("conflict", "来源任务尚未同步，已保留独立任务。");
  const event = source.evolution.events.find((item) => item.id === origin.eventId);
  if (!event || event.revision <= (source.evolution.detachedTaskLinksThrough ?? -1))
    throw new TaskEvolutionError("conflict", "来源转出记录不可用。");
  const expected = buildTransferredTask(source.evolution, origin.eventId);
  if (expected.id !== state.taskId) throw new TaskEvolutionError("conflict", "独立任务与来源转出记录不匹配。");
  assertEvolutionExtension(expected.evolution, state);
  return expected;
}

export async function updateTaskStatus(
  sessionSecret: string,
  taskId: string,
  status: Task["status"],
  request?: NextRequest,
) {
  return mapTaskRow(
    await mutateTaskTransaction(sessionSecret, taskId, request, (row) => {
      const current = mapTaskRow(row);
      if (current.deletedAt) throw new AppwriteRequestError(404, "任务不存在。");
      assertOrdinaryTaskEdit(current, { title: current.title, status });
      return {
        status,
        completedAt: status === "done" ? (current.completedAt ?? new Date().toISOString()) : null,
        syncClientUpdatedAt: null,
      };
    }),
  );
}

export async function deleteTask(
  sessionSecret: string,
  taskId: string,
  request?: NextRequest,
  clientUpdatedAt?: string,
  snapshot?: TaskFormValues,
  syncUserId?: string,
  expectedVersion?: Task,
) {
  return mapTaskRow(
    await mutateTaskTransaction(sessionSecret, taskId, request, async (raw, transactionId) => {
      const current = mapTaskRow(raw);
      assertSyncVersion(current, expectedVersion);
      if (snapshot?.evolution) parseTaskEvolution(snapshot.evolution, taskId);
      if (snapshot?.evolution || expectedVersion) assertEvolutionExtension(current.evolution, snapshot?.evolution);
      if (
        clientUpdatedAt &&
        Date.parse(current.syncClientUpdatedAt ?? current.updatedAt ?? "") >= Date.parse(clientUpdatedAt)
      ) {
        if (snapshot?.evolution && snapshot.evolution.revision > (current.evolution?.revision ?? -1)) {
          throw new TaskEvolutionError("conflict", "云端任务已有修改，已保留本地删除和探索记录。");
        }
        return null;
      }
      if (current.deletedAt && !clientUpdatedAt) return null;
      const timestamp =
        clientUpdatedAt ??
        new Date(
          Math.max(Date.now(), Date.parse(current.syncClientUpdatedAt ?? current.updatedAt ?? "") + 1 || 0),
        ).toISOString();
      if (snapshot?.evolution?.origin && snapshot.evolution.detachedTaskLinksThrough === undefined)
        await validateTaskOrigin(sessionSecret, snapshot.evolution, request);
      if (snapshot?.evolution)
        await stageTransferredTasks(
          sessionSecret,
          syncUserId,
          snapshot.evolution,
          current.evolution,
          transactionId,
          request,
        );
      // A checked delete also represents any edits compacted into this operation.
      // Persist them in the tombstone so a lost commit response can be replayed.
      const checkedSnapshot = expectedVersion && snapshot;
      return {
        ...(checkedSnapshot
          ? {
              ...buildTaskData(
                { ...checkedSnapshot, plannedDate: checkedSnapshot.plannedDate ?? "" },
                undefined,
                timestamp,
              ),
              completedAt: checkedSnapshot.status === "done" ? (current.completedAt ?? timestamp) : null,
            }
          : {}),
        deletedAt: timestamp,
        syncClientUpdatedAt: timestamp,
        ...(snapshot?.evolution
          ? {
              evolutionJson: JSON.stringify(snapshot.evolution),
              title: snapshot.evolution.goal.objective,
              taskName: snapshot.evolution.goal.objective,
              status: snapshot.evolution.status,
              completedAt: snapshot.evolution.status === "done" ? (current.completedAt ?? timestamp) : null,
              ...(!checkedSnapshot && {
                searchText: buildTaskSearchText(snapshot.evolution.goal.objective, current.description, current.tags),
              }),
            }
          : {}),
      };
    }),
  );
}

export async function getTask(sessionSecret: string, taskId: string, request?: Request, includeDeleted = false) {
  const row = await appwriteTaskRequest<AppwriteTaskRow>(
    `/${taskId}`,
    {
      sessionSecret,
      request,
    },
    appwriteTaskRowSchema,
  );

  if (row.deletedAt && !includeDeleted) throw new AppwriteRequestError(404, "任务不存在或已删除。");
  return mapTaskRow(row);
}

export function mapTaskRow(row: AppwriteTaskRow): Task {
  const task: Task = {
    ...mapTaskSummaryRow(row),
    syncClientUpdatedAt: row.syncClientUpdatedAt ?? undefined,
    deletedAt: row.deletedAt ?? undefined,
    ...(row.evolutionJson != null ? { evolution: readTaskEvolutionJson(row.evolutionJson, row.$id) } : {}),
  };
  assertTaskEvolutionProjection(task);
  return task;
}

function mapTaskSummaryRow(row: AppwriteTaskSummaryRow): Task {
  return {
    id: row.$id,
    title: row.title || row.taskName || "",
    description: row.description,
    status: row.status,
    priority: row.priority,
    tags: row.tags ?? [],
    dueDate: normalizeDateOnly(row.dueDate),
    plannedDate: normalizeDateOnly(row.plannedDate),
    createdAt: row.$createdAt,
    updatedAt: row.$updatedAt,
    completedAt: row.completedAt ?? undefined,
  };
}

function buildTaskPermissions(userId: string) {
  return [`read("user:${userId}")`, `update("user:${userId}")`, `delete("user:${userId}")`];
}

function buildTaskData(input: TaskFormValues, taskKey?: number, syncClientUpdatedAt?: string) {
  const tags = Array.from(
    new Set(
      (input.tags ?? "")
        .split(/[，,]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );

  return {
    title: input.title,
    taskName: input.title,
    description: input.description,
    searchText: buildTaskSearchText(input.title, input.description, tags),
    status: input.status,
    priority: input.priority,
    tags,
    dueDate: toAppwriteDateTime(input.dueDate),
    ...(input.plannedDate !== undefined ? { plannedDate: toAppwriteDateTime(input.plannedDate) } : {}),
    completedAt: input.status === "done" ? new Date().toISOString() : null,
    syncClientUpdatedAt: syncClientUpdatedAt ?? null,
    deletedAt: null,
    ...(typeof taskKey === "number" ? { taskId: taskKey } : {}),
  };
}

export function buildTaskSearchText(title: string, description: string, tags: string[]) {
  return [title, description, ...tags]
    .map((value) => value.trim())
    .filter(Boolean)
    .join(" ");
}

function toAppwriteDateTime(value?: string) {
  if (!value) {
    return null;
  }

  return `${value}T00:00:00.000Z`;
}

function normalizeDateOnly(value?: string | null) {
  if (!value) {
    return undefined;
  }

  return value.slice(0, 10);
}

function queryIsNotNull(attribute: string) {
  return buildQuery("isNotNull", attribute);
}

function queryEqual(attribute: string, value: string) {
  return buildQuery("equal", attribute, value);
}

function queryNotEqual(attribute: string, value: string) {
  return buildQuery("notEqual", attribute, value);
}

function querySelect(attributes: string[]) {
  return JSON.stringify({ method: "select", values: attributes });
}

function queryOr(queries: string[]) {
  return JSON.stringify({ method: "or", values: queries.map((value) => JSON.parse(value)) });
}

function queryAnd(queries: string[]) {
  return JSON.stringify({ method: "and", values: queries.map((value) => JSON.parse(value)) });
}

function queryGreaterThanEqual(attribute: string, value: string) {
  return buildQuery("greaterThanEqual", attribute, value);
}

function queryLessThan(attribute: string, value: string) {
  return buildQuery("lessThan", attribute, value);
}

function queryOffset(value: number) {
  return buildQuery("offset", undefined, value);
}

function queryOrderAsc(attribute: string) {
  return buildQuery("orderAsc", attribute);
}

function queryOrderDesc(attribute: string) {
  return buildQuery("orderDesc", attribute);
}

function queryLimit(value: number) {
  return buildQuery("limit", undefined, value);
}

function buildQuery(method: string, attribute?: string, value?: string | number) {
  return JSON.stringify({
    method,
    ...(attribute === undefined ? {} : { attribute }),
    ...(value === undefined ? {} : { values: [value] }),
  });
}

async function appwriteTaskRequest<T = unknown>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    sessionSecret?: string;
    body?: unknown;
    request?: Request;
    searchParams?: { queries: string[]; total?: boolean };
    includeDeleted?: boolean;
    useAdminKey?: boolean;
  },
  schema?: z.ZodType<T>,
) {
  if (!hasAppwriteDatabaseEnv || !appwriteDatabaseId || !appwriteTasksTableId) {
    throw new Error("Appwrite database configuration is incomplete.");
  }

  const payload = await appwriteFetch<unknown>({
    path: `/tablesdb/${appwriteDatabaseId}/tables/${appwriteTasksTableId}/rows${path}`,
    method: options.method,
    body: options.body,
    sessionSecret: options.sessionSecret,
    useAdminKey: options.useAdminKey,
    request: options.request,
    searchParams:
      path === "" && !options.method && !options.includeDeleted
        ? {
            ...options.searchParams,
            queries: [...(options.searchParams?.queries ?? []), buildQuery("isNull", "deletedAt")],
          }
        : options.searchParams,
    errorMessage: "Task request failed.",
  });

  return schema ? schema.parse(payload) : (payload as T);
}
