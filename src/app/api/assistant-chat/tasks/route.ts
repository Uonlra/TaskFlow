import { z } from "zod";

import { assistantErrorPayload, type AssistantErrorCode } from "@/features/assistant-chat/assistant-errors";
import {
  focusedTaskIdSchema,
  planningScopeSchema,
  taskPickerPageSize,
  toFocusedAssistantTask,
} from "@/features/assistant-chat/task-focus";
import { AppwriteRequestError } from "@/shared/lib/appwrite/request";
import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { getAppwriteSessionSecret } from "@/shared/lib/appwrite/session";
import { getTask, listPlanningTasks } from "@/shared/lib/appwrite/tasks";

const query = z
  .object({
    id: focusedTaskIdSchema.optional(),
    backlog: planningScopeSchema.optional(),
    day: z.iso.date().optional(),
    search: z.string().trim().max(80).optional(),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
  })
  .refine(({ id, backlog, day }) => {
    if (id && backlog) return false;
    return (backlog !== "today" && backlog !== "overdue") || Boolean(day);
  });

const headers = { "Cache-Control": "private, no-store" };

function failure(code: AssistantErrorCode, status: number) {
  return Response.json(assistantErrorPayload(code), { headers, status });
}

export async function GET(request: Request) {
  const auth = await getCurrentAuthEnvelope();
  if (!auth?.user) return failure("login_required", 401);
  if (request.headers.get("X-TaskFlow-Account-Id") !== auth.user.id) return failure("account_changed", 403);
  const input = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!input.success) return failure("invalid_request", 400);
  const secret = await getAppwriteSessionSecret();
  if (!secret) return failure("login_required", 401);

  const { id, search, offset, backlog, day } = input.data;
  try {
    if (id) {
      const task = await getTask(secret, id, request);
      return Response.json({ task: toFocusedAssistantTask(task) }, { headers });
    }
    const { tasks, total } = await listPlanningTasks(
      secret,
      {
        activeOnly: Boolean(backlog),
        search,
        offset,
        limit: taskPickerPageSize,
        ...(backlog === "today" && { plannedOrDueOn: day }),
        ...(backlog === "overdue" && { dueBefore: day }),
        ...(backlog === "high" && { priority: "high" as const }),
      },
      request,
    );
    return Response.json(
      {
        tasks: tasks.map(({ id, title, status, dueDate, priority, plannedDate }) => ({
          id,
          title,
          status,
          dueDate,
          ...(backlog && { priority, plannedDate }),
        })),
        ...(backlog && { total }),
        hasMore: offset + tasks.length < total && tasks.length > 0,
      },
      { headers },
    );
  } catch (error) {
    if (id && error instanceof AppwriteRequestError && [401, 403, 404].includes(error.status)) {
      return failure("task_unavailable", 404);
    }
    return failure("task_read_failed", 503);
  }
}
