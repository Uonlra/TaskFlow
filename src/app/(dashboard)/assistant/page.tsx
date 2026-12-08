import type { Metadata } from "next";
import Link from "next/link";

import { AssistantChat } from "@/features/assistant-chat/assistant-chat";
import styles from "@/features/assistant-chat/assistant-chat.module.css";
import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { hasAppwriteAssistantSessions } from "@/shared/lib/appwrite/env";

export const metadata: Metadata = { title: "AI 助手" };

export default async function AssistantPage() {
  const auth = await getCurrentAuthEnvelope();

  return (
    <section className={styles.workspace}>
      <h1>AI 助手</h1>
      {auth?.user ? (
        <AssistantChat key={auth.user.id} accountId={auth.user.id} cloudEnabled={hasAppwriteAssistantSessions} />
      ) : (
        <p>
          请先<Link href="/login">登录</Link>再使用 AI 助手。
        </p>
      )}
    </section>
  );
}
