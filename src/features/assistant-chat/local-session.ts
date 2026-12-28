import type { UIMessage } from "ai";
import { z } from "zod";

import { changeThread, type ThreadAction } from "./conversation-history";
import {
  draftToolPart,
  messagePartSchema,
  messageSchema,
  originalThreadId,
  sessionSnapshotSchema,
  type AssistantSessionSnapshot,
} from "./session-snapshot";

export const cachedCloudStateSchema = z.object({
  baseRevision: z.uuid().nullable(),
  pending: z.boolean(),
  pendingSince: z.number().optional(),
  attemptedRevision: z.uuid().optional(),
});
export type CachedCloudState = z.infer<typeof cachedCloudStateSchema>;
const sessionSchema = sessionSnapshotSchema.safeExtend({ cloud: cachedCloudStateSchema.optional() });
type StoredSession = z.infer<typeof sessionSchema>;
export type LocalAssistantSession = ReturnType<typeof openLocalAssistantSession>;
export type LocalSessionStatus = "available" | "unavailable" | "changed";

export function openLocalAssistantSession(accountId: string) {
  const key = `taskflow.assistant-chat.v1.${encodeURIComponent(accountId)}`;
  let snapshot: StoredSession = { messages: [], drafts: {} };
  let lastWritten: string | null = null;
  let initialStatus: LocalSessionStatus = "available";
  let closed = false;
  let version = 0;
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

  function record(value: AssistantSessionSnapshot) {
    version++;
    snapshot = { ...value, cloud: snapshot.cloud && { ...snapshot.cloud, pending: true, pendingSince: Date.now() } };
    return persist();
  }

  return {
    storageKey: key,
    // A storage event can already be obsolete by the time a suspended tab wakes up.
    readExternal() {
      if (closed) return;
      try {
        const serialized = localStorage.getItem(key);
        if (serialized === lastWritten) return;
        const value: StoredSession =
          serialized === null ? { messages: [], drafts: {} } : sessionSchema.parse(JSON.parse(serialized));
        return {
          value,
          accept() {
            snapshot = value;
            lastWritten = serialized;
            version++;
          },
        };
      } catch {
        // Invalid or inaccessible storage must not replace a working conversation.
        return;
      }
    },
    initialStatus,
    initialMessages: snapshot.messages satisfies UIMessage[],
    get version() {
      return version;
    },
    get threadId() {
      return snapshot.id ?? originalThreadId;
    },
    readSnapshot(): AssistantSessionSnapshot {
      const value = { ...snapshot };
      delete value.cloud;
      return value;
    },
    // Keep a tab's unfinished prompt on its original thread without broadcasting a navigation.
    viewThread(id: string) {
      const next = changeThread(snapshot, { type: "open", id });
      snapshot = { ...next, cloud: snapshot.cloud };
      version++;
    },
    changeThread(action: ThreadAction) {
      const prior = snapshot;
      const next = changeThread(snapshot, action);
      if (next === prior) return "available" as const;
      const result = record(next);
      if (result !== "available") snapshot = prior;
      return result;
    },
    readCloudState() {
      return snapshot.cloud;
    },
    recordCloudState(cloud: CachedCloudState) {
      snapshot = { ...snapshot, cloud };
      return persist();
    },
    replaceSnapshot(value: AssistantSessionSnapshot, cloud: CachedCloudState) {
      const previous = snapshot;
      snapshot = { ...value, cloud };
      const result = persist();
      if (result === "changed") snapshot = previous;
      else version++;
      return result;
    },
    seal() {
      closed = true;
    },
    readDraft(id: string) {
      return snapshot.drafts[id];
    },
    saveDraft(id: string, edit: AssistantSessionSnapshot["drafts"][string], threadId?: string) {
      const updatedAt = new Date().toISOString();
      if (threadId && threadId !== (snapshot.id ?? originalThreadId)) {
        // A pending task creation may finish after the user switched conversations.
        if (!snapshot.history?.some((thread) => thread.id === threadId)) return "available" as const;
        return record({
          ...snapshot,
          history: snapshot.history.map((thread) =>
            thread.id !== threadId ? thread : { ...thread, updatedAt, drafts: { ...thread.drafts, [id]: edit } },
          ),
        });
      }
      return record({ ...snapshot, updatedAt, drafts: { ...snapshot.drafts, [id]: edit } });
    },
    saveMessages(messages: UIMessage[], threadId?: string) {
      if (threadId && threadId !== (snapshot.id ?? originalThreadId)) return "available" as const;
      const saved = messages.flatMap((message) => {
        const parts = message.parts.flatMap((part) => {
          const result = messagePartSchema.safeParse(part);
          return result.success ? [result.data] : [];
        });
        const result = messageSchema.safeParse({ ...message, parts });
        return result.success ? [result.data] : [];
      });
      const draftIds = new Set(
        saved.flatMap(({ parts }) =>
          parts.flatMap((part) =>
            part.type === draftToolPart && part.state === "output-available"
              ? part.output.drafts.map(({ id }) => id)
              : [],
          ),
        ),
      );
      const drafts = Object.fromEntries(Object.entries(snapshot.drafts).filter(([id]) => draftIds.has(id)));
      return record({ ...snapshot, updatedAt: new Date().toISOString(), messages: saved, drafts });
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
