import type { TaskFilters } from "@/features/tasks/types/task-filters";
import type {
  Task,
  TaskCategoryCounts,
  TaskListItem,
  TaskPriority,
  TaskStatus,
} from "@/features/tasks/types/task.types";
import { TASK_PRIORITIES, TASK_STATUSES } from "@/features/tasks/types/task-values";
import {
  DASHBOARD_RANGE_VALUES,
  TASK_QUERY_KEYS,
  TASK_DUE_FILTERS,
  TASK_RISK_FILTERS,
  type DashboardRangeValue,
} from "@/shared/lib/constants/query-params";
import {
  addTaskDays,
  formatTaskDateParam,
  getTaskWeekStart,
  parseTaskDateParam,
} from "@/features/tasks/utils/task-date-filters";
import { sortTasks } from "@/features/tasks/utils/task-deadline";

export const DEFAULT_TASK_PAGE_SIZE = 50;
export const MAX_TASK_PAGE_SIZE = 100;
export const DEFAULT_TASK_FILTERS: TaskFilters = {
  query: "",
  tag: "",
  status: "active",
  priority: "all",
  due: "",
  risk: "",
  date: "",
  range: "",
  sort: "created_asc",
};

export type TaskPageResult = {
  tasks: TaskListItem[];
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
  categoryCounts: TaskCategoryCounts;
  hasUnavailableTasks?: true;
};

export type TaskListCondition =
  | { status: TaskStatus | "active" }
  | { priority: TaskPriority }
  | { deadline: { from?: string; to?: string } }
  | { any: TaskListCondition[] };

export function getTaskListDay() {
  return formatTaskDateParam(new Date());
}

export function getTaskPageBounds(total: number, page: number, pageSize: number) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(normalizeTaskPage(page), totalPages);
  return { page: safePage, start: (safePage - 1) * pageSize, hasNext: safePage < totalPages };
}

export function normalizeTaskPageSize(pageSize: number) {
  return Number.isFinite(pageSize)
    ? Math.min(MAX_TASK_PAGE_SIZE, Math.max(1, Math.floor(pageSize)))
    : DEFAULT_TASK_PAGE_SIZE;
}

export function getTaskPage(
  tasks: Task[],
  filters: TaskFilters,
  page = 1,
  pageSize = DEFAULT_TASK_PAGE_SIZE,
  asOf = getTaskListDay(),
): TaskPageResult {
  return paginateTaskList(filterTaskList(tasks, filters, asOf), buildTaskCategoryCounts(tasks, asOf), page, pageSize);
}

export function paginateTaskList(
  filteredTasks: Task[],
  categoryCounts: TaskCategoryCounts,
  page: number,
  pageSize = DEFAULT_TASK_PAGE_SIZE,
): TaskPageResult {
  const size = normalizeTaskPageSize(pageSize);
  const bounds = getTaskPageBounds(filteredTasks.length, page, size);

  return {
    tasks: filteredTasks.slice(bounds.start, bounds.start + size),
    total: filteredTasks.length,
    page: bounds.page,
    pageSize: size,
    hasNext: bounds.hasNext,
    categoryCounts,
  };
}

export function taskListTextMatcher(filters: Pick<TaskFilters, "query" | "tag">) {
  const query = filters.query.trim().toLowerCase();
  const tag = filters.tag.trim().toLowerCase();
  return (task: Task) =>
    (!query ||
      task.title.toLowerCase().includes(query) ||
      task.description.toLowerCase().includes(query) ||
      task.tags.some((value) => value.toLowerCase().includes(query))) &&
    (!tag || task.tags.some((value) => value.toLowerCase().includes(tag)));
}

export function filterTaskList(tasks: Task[], filters: TaskFilters, asOf = getTaskListDay()) {
  const conditions = buildTaskListConditions(filters, asOf);
  const matchesText = taskListTextMatcher(filters);
  return sortTasks(
    tasks.filter(
      (task) =>
        !task.deletedAt && conditions.every((condition) => matchesCondition(task, condition)) && matchesText(task),
    ),
    filters.sort,
  );
}

export function buildTaskCategoryCounts(tasks: Task[], asOf = getTaskListDay()): TaskCategoryCounts {
  const near = buildTaskListConditions({ ...DEFAULT_TASK_FILTERS, due: "near" }, asOf);
  return tasks.reduce(
    (counts, task) => {
      if (task.deletedAt) return counts;
      counts.all += 1;
      if (task.status === "done") counts.done += 1;
      else {
        counts.active += 1;
        if (task.priority === "high") counts.activeHigh += 1;
      }
      if (near.every((condition) => matchesCondition(task, condition))) counts.near += 1;
      return counts;
    },
    { near: 0, active: 0, done: 0, all: 0, activeHigh: 0 },
  );
}

export function getTaskListEmptyState(workspaceTotal: number) {
  return workspaceTotal === 0
    ? { title: "还没有任务", description: "新建第一条任务，开始整理当前事项。" }
    : { title: "没有匹配结果", description: "换个关键词，或清除筛选查看全部任务。" };
}

export function parseTaskFiltersFromParams(params: Pick<URLSearchParams, "get">): TaskFilters {
  const status = parseEnum(params.get("status"), [...TASK_STATUSES, "active", "all"] as const) ?? "active";
  const priority = parseEnum(params.get("priority"), [...TASK_PRIORITIES, "all"] as const) ?? "all";
  const due = parseEnum(params.get("due"), Object.values(TASK_DUE_FILTERS) as TaskDueValue[]) ?? "";
  const risk = parseEnum(params.get("risk"), Object.values(TASK_RISK_FILTERS) as TaskRiskValue[]) ?? "";
  const sort =
    parseEnum(params.get("sort"), [
      "created_asc",
      "created_desc",
      "updated_desc",
      "priority_desc",
      "due_asc",
    ] as const) ?? "created_asc";
  const range = parseEnum(params.get("range"), Object.values(DASHBOARD_RANGE_VALUES) as DashboardRangeValue[]) ?? "";
  const parsedDate = parseTaskDateParam(params.get("date") ?? undefined);

  return {
    query: params.get("query") ?? "",
    tag: params.get("tag") ?? "",
    status,
    priority,
    due,
    risk,
    date: parsedDate ? (params.get("date") ?? "") : "",
    range,
    sort,
  };
}

export function parseTaskPageParam(value: string | null) {
  return normalizeTaskPage(Number(value));
}

function normalizeTaskPage(page: number) {
  return Number.isFinite(page) ? Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(page))) : 1;
}

export function buildTaskListConditions(filters: TaskFilters, asOf = getTaskListDay()): TaskListCondition[] {
  const today = parseTaskDateParam(asOf) ?? new Date();
  const selected = parseTaskDateParam(filters.date);
  const day = (offset: number) => formatTaskDateParam(addTaskDays(today, offset));
  const conditions: TaskListCondition[] = [];
  if (filters.status !== "all") conditions.push({ status: filters.status });
  if (filters.priority !== "all") conditions.push({ priority: filters.priority });

  if (filters.range === DASHBOARD_RANGE_VALUES.all) {
    conditions.push({ deadline: {} });
  } else if (filters.range === DASHBOARD_RANGE_VALUES.week) {
    const start = getTaskWeekStart(selected ?? today);
    conditions.push({ deadline: { from: formatTaskDateParam(start), to: formatTaskDateParam(addTaskDays(start, 7)) } });
  } else if (selected || filters.range === DASHBOARD_RANGE_VALUES.today) {
    const start = selected ?? today;
    conditions.push({ deadline: { from: formatTaskDateParam(start), to: formatTaskDateParam(addTaskDays(start, 1)) } });
  } else if (filters.due) {
    if (filters.status !== "active") conditions.push({ status: "active" });
    const deadline = {
      overdue: { to: day(0) },
      today: { from: day(0), to: day(1) },
      upcoming: { from: day(1), to: day(4) },
      near: { from: day(0), to: day(4) },
    }[filters.due];
    conditions.push({ deadline });
  }

  if (filters.risk) {
    if (
      filters.status !== "active" &&
      !conditions.some((condition) => "status" in condition && condition.status === "active")
    ) {
      conditions.push({ status: "active" });
    }
    const overdue = { deadline: { to: day(0) } };
    if (filters.risk === TASK_RISK_FILTERS.overdue) conditions.push(overdue);
    else if (filters.risk === TASK_RISK_FILTERS.high) conditions.push({ any: [{ priority: "high" }, overdue] });
    else {
      const medium = filters.risk === TASK_RISK_FILTERS.medium;
      conditions.push({
        any: [{ priority: medium ? "medium" : "low" }, { deadline: { from: day(0), to: day(medium ? 2 : 4) } }],
      });
    }
  }
  return conditions;
}

function matchesCondition(task: Task, condition: TaskListCondition): boolean {
  if ("status" in condition)
    return condition.status === "active" ? task.status !== "done" : task.status === condition.status;
  if ("priority" in condition) return task.priority === condition.priority;
  if ("any" in condition) return condition.any.some((option) => matchesCondition(task, option));
  const deadline = task.dueDate?.slice(0, 10);
  const { from, to } = condition.deadline;
  return Boolean(deadline && (!from || deadline >= from) && (!to || deadline < to));
}

function parseEnum<const T extends readonly string[]>(value: string | null, values: T): T[number] | undefined {
  return value && (values as readonly string[]).includes(value) ? (value as T[number]) : undefined;
}

type TaskDueValue = (typeof TASK_DUE_FILTERS)[keyof typeof TASK_DUE_FILTERS] | "";
type TaskRiskValue = (typeof TASK_RISK_FILTERS)[keyof typeof TASK_RISK_FILTERS] | "";

export function buildTaskPageParams(
  filters: TaskFilters,
  page: number,
  { pageSize = DEFAULT_TASK_PAGE_SIZE, asOf }: { pageSize?: number; asOf?: string } = {},
) {
  const params = new URLSearchParams();
  const entries: Array<[string, string, string]> = [
    [TASK_QUERY_KEYS.query, filters.query, ""],
    [TASK_QUERY_KEYS.tag, filters.tag, ""],
    [TASK_QUERY_KEYS.status, filters.status, DEFAULT_TASK_FILTERS.status],
    [TASK_QUERY_KEYS.priority, filters.priority, "all"],
    [TASK_QUERY_KEYS.due, filters.due, ""],
    [TASK_QUERY_KEYS.risk, filters.risk, ""],
    [TASK_QUERY_KEYS.date, filters.date, ""],
    [TASK_QUERY_KEYS.range, filters.range, ""],
    [TASK_QUERY_KEYS.sort, filters.sort, DEFAULT_TASK_FILTERS.sort],
  ];

  entries.forEach(([key, value, fallback]) => {
    if (value && value !== fallback) params.set(key, value);
  });
  params.set(TASK_QUERY_KEYS.page, String(page));
  params.set("limit", String(normalizeTaskPageSize(pageSize)));
  if (asOf) params.set("asOf", asOf);
  return params;
}
