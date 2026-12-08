import type { UIMessage } from "ai";
import { z } from "zod";

import {
  draftToolPart,
  messagePartSchema,
  messageSchema,
  sessionSnapshotSchema,
  type AssistantSessionSnapshot,
} from "./session-snapshot";

export const cachedCloudStateSchema = z.object({
  baseRevision: z.uuid().nullable(),
  pending: z.boolean(),
  attemptedRevision: z.uuid().optional(),
});
export type CachedCloudState = z.infer<typeof cachedCloudStateSchema>;
const sessionSchema = sessionSnapshotSchema.extend({ cloud: cachedCloudStateSchema.optional() });
export type LocalAssistantSession = ReturnType<typeof openLocalAssistantSession>;
export type LocalSessionStatus = "available" | "unavailable" | "changed";

export function openLocalAssistantSession(accountId: string) {
  const key = `taskflow.assistant-chat.v1.${encodeURIComponent(accountId)}`;
  let snapshot: z.infer<typeof sessionSchema> = { messages: [], drafts: {} };
  let lastWritten: string | null = null;
  let initialStatus: LocalSessionStatus = "available";
  let closed = false;
  try {
    lastWritten = localStorage.getItem(key);
    if (lastWritten !== null) {
      const saved = sessionSchema.safeParse(JSON.parse(lastWritten));
      if (saved.success) snapshot = saved.data;
      else initialStatus = "unavailable";
    }
  } catch {
    initialStatus = "unavailable";
  }

  function persist(): LocalSessionStatus {
    if (closed) return "available";
    try {
      const serialized = JSON.stringify(snapshot);
      const existing = localStorage.getItem(key);
      if (existing === serialized) {
        lastWritten = existing;
        return "available";
      }
      if (existing !== lastWritten) return "changed";
      localStorage.setItem(key, serialized);
      lastWritten = serialized;
      return "available";
    } catch {
      return "unavailable";
    }
  }

  return {
    initialStatus,
    initialMessages: snapshot.messages satisfies UIMessage[],
    readSnapshot(): AssistantSessionSnapshot {
      return { messages: snapshot.messages, drafts: snapshot.drafts };
    },
    readCloudState() {
      return snapshot.cloud;
    },
    recordCloudState(cloud: CachedCloudState) {
      snapshot = { ...snapshot, cloud };
      return persist();
    },
    replaceSnapshot(value: AssistantSessionSnapshot, cloud: CachedCloudState) {
      snapshot = { ...value, cloud };
      return persist();
    },
    seal() {
      closed = true;
    },
    readDraft(id: string) {
      return snapshot.drafts[id];
    },
    saveDraft(id: string, record: AssistantSessionSnapshot["drafts"][string]) {
      snapshot.drafts = { ...snapshot.drafts, [id]: record };
      if (snapshot.cloud) snapshot.cloud = { ...snapshot.cloud, pending: true };
      return persist();
    },
    saveMessages(messages: UIMessage[]) {
      snapshot.messages = messages.flatMap((message) => {
        const parts = message.parts.flatMap((part) => {
          const result = messagePartSchema.safeParse(part);
          return result.success ? [result.data] : [];
        });
        const result = messageSchema.safeParse({ ...message, parts });
        return result.success ? [result.data] : [];
      });
      const draftIds = new Set(
        snapshot.messages.flatMap(({ parts }) =>
          parts.flatMap((part) =>
            part.type === draftToolPart && part.state === "output-available"
              ? part.output.drafts.map(({ id }) => id)
              : [],
          ),
        ),
      );
      snapshot.drafts = Object.fromEntries(Object.entries(snapshot.drafts).filter(([id]) => draftIds.has(id)));
      if (snapshot.cloud) snapshot.cloud = { ...snapshot.cloud, pending: true };
      return persist();
    },
    clear(): LocalSessionStatus {
      try {
        if (localStorage.getItem(key) !== lastWritten) return "changed";
        localStorage.removeItem(key);
        closed = true;
        return "available";
      } catch {
        return "unavailable";
      }
    },
  };
}
