import { ROUTES } from "@/shared/lib/constants/routes";

const RETURN_VIEW_KEY = "taskflow:task-list-return";

export type TaskListReturnView = {
  taskId: string;
  tableScrollTop: number;
  pageScrollTop: number;
};

export function taskListHref(query?: string | null) {
  const search = new URLSearchParams(query ?? "").toString();
  return search ? `${ROUTES.tasks}?${search}` : ROUTES.tasks;
}

export function taskDetailFromListHref(taskId: string, listQuery = "") {
  const path = `${ROUTES.tasks}/${encodeURIComponent(taskId)}`;
  return listQuery ? `${path}?${new URLSearchParams({ from: listQuery })}` : path;
}

export function rememberTaskListView(href: string, workspace: string, view: TaskListReturnView) {
  try {
    sessionStorage.setItem(RETURN_VIEW_KEY, JSON.stringify({ href, workspace, ...view }));
  } catch {
    // The return link still carries the filters and page when storage is unavailable.
  }
}

export function takeTaskListView(href: string, workspace: string): TaskListReturnView | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(RETURN_VIEW_KEY) ?? "null");
    if (!saved || saved.href !== href || saved.workspace !== workspace) return null;
    sessionStorage.removeItem(RETURN_VIEW_KEY);
    if (typeof saved.taskId !== "string") return null;
    return {
      taskId: saved.taskId,
      tableScrollTop: Number.isFinite(saved.tableScrollTop) ? Math.max(0, saved.tableScrollTop) : 0,
      pageScrollTop: Number.isFinite(saved.pageScrollTop) ? Math.max(0, saved.pageScrollTop) : 0,
    };
  } catch {
    return null;
  }
}
