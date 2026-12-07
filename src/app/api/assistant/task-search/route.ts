import type { NextRequest } from "next/server";
import { assistantAccountHeader } from "@/features/assistant/draft-contract";
import {
  ASSISTANT_SEARCH_PAGE_SIZE,
  MAX_ASSISTANT_SEARCH_LENGTH,
  type AssistantSearchPage,
} from "@/features/assistant/task-search-contract";
import { isAssistantAllowed } from "@/features/assistant/server/model-service";
import { DEFAULT_TASK_FILTERS, getTaskPage } from "@/features/tasks/utils/task-list-query";
import { handleApiError } from "@/shared/lib/api/error";
import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { getAppwriteSessionSecret } from "@/shared/lib/appwrite/session";
import { listTasks } from "@/shared/lib/appwrite/tasks";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const [sessionSecret, auth] = await Promise.all([getAppwriteSessionSecret(), getCurrentAuthEnvelope()]);
  if (!sessionSecret || !auth?.user)
    return Response.json({ message: "请登录后再搜索任务。" }, { status: 401, headers });
  if (request.headers.get(assistantAccountHeader) !== auth.user.id)
    return Response.json({ message: "当前工作区与登录账号不一致，请重新打开助手。" }, { status: 403, headers });
  if (!isAssistantAllowed(auth.user.id))
    return Response.json({ message: "当前账号尚未开放 AI 助手。" }, { status: 403, headers });

  const query = request.nextUrl.searchParams.get("query")?.trim();
  const page = Number(request.nextUrl.searchParams.get("page") ?? 1);
  if (!query || query.length > MAX_ASSISTANT_SEARCH_LENGTH)
    return Response.json(
      { message: `请输入 1 至 ${MAX_ASSISTANT_SEARCH_LENGTH} 个字符的搜索关键词。` },
      { status: 400, headers },
    );
  if (!Number.isSafeInteger(page) || page < 1)
    return Response.json({ message: "搜索页码无效。" }, { status: 400, headers });

  try {
    // Literal matching also finds short Chinese terms and older rows without a full-text index value.
    const tasks = await listTasks(sessionSecret, request);
    const result = getTaskPage(
      tasks,
      { ...DEFAULT_TASK_FILTERS, status: "all", sort: "updated_desc", query },
      page,
      ASSISTANT_SEARCH_PAGE_SIZE,
    );
    const summary: AssistantSearchPage = {
      tasks: result.tasks.map(({ id, title, status, priority, dueDate }) => ({ id, title, status, priority, dueDate })),
      page: result.page,
      total: result.total,
      hasNext: result.hasNext,
    };
    return Response.json(summary, { headers });
  } catch (error) {
    const response = handleApiError(error, "搜索任务失败，请稍后重试。");
    response.headers.set("Cache-Control", headers["Cache-Control"]);
    return response;
  }
}
