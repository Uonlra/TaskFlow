import type { Metadata } from "next";

import { AssistantWorkspace } from "@/features/assistant-chat/assistant-workspace";
import { focusedTaskIdSchema, focusedTaskQuery } from "@/features/assistant-chat/task-focus";
import { hasAppwriteAssistantSessions } from "@/shared/lib/appwrite/env";

export const metadata: Metadata = { title: "AI 助手" };

export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const requested = params[focusedTaskQuery];
  const task = focusedTaskIdSchema.safeParse(requested);
  return (
    <AssistantWorkspace
      cloudEnabled={hasAppwriteAssistantSessions}
      taskId={task.success ? task.data : undefined}
      invalidTask={requested !== undefined && !task.success}
      resume={typeof params.resume === "string" ? params.resume : undefined}
    />
  );
}
