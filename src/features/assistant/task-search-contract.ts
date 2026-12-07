import type { Task } from "@/features/tasks/types/task.types";

export type AssistantSearchTask = Pick<Task, "id" | "title" | "priority" | "status" | "dueDate">;
export type AssistantSearchPage = { tasks: AssistantSearchTask[]; total: number; page: number; hasNext: boolean };
export type SearchAssistantTasks = (query: string, page: number, signal: AbortSignal) => Promise<AssistantSearchPage>;
export const MAX_ASSISTANT_SEARCH_LENGTH = 200;
export const ASSISTANT_SEARCH_PAGE_SIZE = 10;

// Only route explicit search requests away from the task creation flow.
export function readTaskSearchCommand(input: string, keywordField = false): string | null {
  const command = /^(?:(?:请|麻烦)\s*)?(?:(?:帮我\s*)?(?:搜索|查找|查询|找一找|搜一搜)|帮我\s*[找搜])/u;
  const text = input.trim();
  const match = command.exec(text);
  if (!match) return null;
  // In the keyword box a title such as “搜索算法” is a literal term.
  if (keywordField && !/^(请|麻烦|帮我)/u.test(text) && !/[:：\s]|的任务[。？！?!]?$/u.test(text)) return null;
  const keyword = text
    .slice(match[0].length)
    .trim()
    .replace(/^(?:一下\s*)?(?:任务\s*[:：]|[:：])?\s*/u, "")
    .replace(/^关于\s*/u, "")
    .replace(/[。？！?!]+$/u, "")
    .trim()
    .replace(/(?:相关的?任务|有关的?任务|的任务)$/u, "")
    .trim();
  if (keyword === "任务") return "";
  return keyword.replace(/^(?:「(.+)」|“(.+)”|"(.+)")$/u, (_match, corner, curly, quoted) => corner ?? curly ?? quoted);
}
