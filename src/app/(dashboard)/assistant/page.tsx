import type { Metadata } from "next";
import Link from "next/link";

import { AssistantChat } from "@/features/assistant-chat/assistant-chat";
import { assistantErrors } from "@/features/assistant-chat/assistant-errors";
import { buildAssistantSettingsHref } from "@/features/assistant-chat/assistant-navigation";
import styles from "@/features/assistant-chat/assistant-chat.module.css";
import { hasDeepSeekKey } from "@/features/assistant-chat/deepseek-key-repository";
import { reportDeepSeekStorageError } from "@/features/assistant-chat/deepseek-storage-error";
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
  const [selectedTask, keyStatus] = await Promise.all([
    session && taskId.success ? getTask(session, taskId.data).catch(() => null) : null,
    auth?.user
      ? hasDeepSeekKey(auth.user.id)
          .then((configured) => ({ configured, error: undefined }))
          .catch((error: unknown) => ({ configured: false, error: reportDeepSeekStorageError(error, "status") }))
      : null,
  ]);
  const focusedTask = selectedTask ? toFocusedAssistantTask(selectedTask) : undefined;

  return (
    <section className={styles.workspace}>
      <h1>AI 助手</h1>
      {auth?.user ? (
        <>
          {!keyStatus?.configured && (
            <p role="status" className={styles.storageNotice}>
              {keyStatus?.error ? assistantErrors[keyStatus.error] : "开始对话前，请先保存自己的 DeepSeek API Key。"}
              <Link href={buildAssistantSettingsHref(taskId.success ? taskId.data : undefined)} prefetch={false}>
                打开 AI 助手设置
              </Link>
            </p>
          )}
          {requestedTask !== undefined && !focusedTask && (
            <p role="status" className={styles.storageNotice}>
              暂时无法打开这条任务。你仍可以使用助手对话。
            </p>
          )}
          <AssistantChat
            key={JSON.stringify([auth.user.id, focusedTask?.id])}
            accountId={auth.user.id}
            cloudEnabled={hasAppwriteAssistantSessions}
            canSend={keyStatus?.configured === true}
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
