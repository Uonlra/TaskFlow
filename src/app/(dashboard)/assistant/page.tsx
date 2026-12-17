import type { Metadata } from "next";
import Link from "next/link";

import { AssistantChat } from "@/features/assistant-chat/assistant-chat";
import styles from "@/features/assistant-chat/assistant-chat.module.css";
import { focusedTaskIdSchema, focusedTaskQuery, toFocusedAssistantTask } from "@/features/assistant-chat/task-focus";
import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { hasAppwriteAssistantSessions } from "@/shared/lib/appwrite/env";
import { getAppwriteSessionSecret } from "@/shared/lib/appwrite/session";
import { getTask } from "@/shared/lib/appwrite/tasks";

export const metadata: Metadata = { title: "AI 助手" };

export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await getCurrentAuthEnvelope();
  const requestedTask = (await searchParams)[focusedTaskQuery];
  const taskId = focusedTaskIdSchema.safeParse(requestedTask);
  const session = auth?.user && taskId.success ? await getAppwriteSessionSecret() : null;
  const selectedTask = session && taskId.success ? await getTask(session, taskId.data).catch(() => null) : null;
  const focusedTask = selectedTask ? toFocusedAssistantTask(selectedTask) : undefined;

  return (
    <section className={styles.workspace}>
      <h1>AI 助手</h1>
      {auth?.user ? (
        <>
          {requestedTask !== undefined && !focusedTask && (
            <p role="status" className={styles.storageNotice}>
              暂时无法打开这条任务。你仍可以使用助手对话。
            </p>
          )}
          <AssistantChat
            key={JSON.stringify([auth.user.id, focusedTask?.id])}
            accountId={auth.user.id}
            cloudEnabled={hasAppwriteAssistantSessions}
            focusedTask={focusedTask}
          />
        </>
      ) : (
        <p>
          请先<Link href="/login">登录</Link>再使用 AI 助手。
        </p>
      )}
    </section>
  );
}
