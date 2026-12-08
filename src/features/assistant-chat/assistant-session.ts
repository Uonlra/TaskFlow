import type { UIMessage } from "ai";

import { ApiRequestError, requestJson } from "@/shared/lib/api/client";

import { openLocalAssistantSession, type LocalSessionStatus } from "./local-session";
import { cloudSessionSchema, emptySessionSnapshot, type AssistantSessionSnapshot } from "./session-snapshot";

export type CloudSyncStatus = "local" | "syncing" | "synced" | "offline" | "conflict";
export type AssistantSession = ReturnType<typeof createAssistantSession>;

export function createAssistantSession(accountId: string, enabled: boolean, report: (status: CloudSyncStatus) => void) {
  const local = openLocalAssistantSession(accountId);
  const api = "/api/assistant-chat/session";
  const headers = { "X-TaskFlow-Account-Id": accountId };
  let status: CloudSyncStatus = enabled ? "syncing" : "local";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<CloudSyncStatus> | undefined;
  let clearing = false;
  let cleared = false;

  function update(value: CloudSyncStatus) {
    status = value;
    report(value);
    return value;
  }

  async function write(snapshot: AssistantSessionSnapshot, baseRevision: string | null, revision: string) {
    const response = await requestJson<{ revision: string }>(api, {
      method: "PUT",
      headers,
      body: { baseRevision, revision, snapshot },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.revision !== revision) throw new Error("会话确认无效。");
  }

  function schedule(storage: LocalSessionStatus) {
    if (!enabled || cleared) return storage;
    if (storage === "changed") update("conflict");
    if (status === "conflict" || status === "offline" || clearing) return storage;
    clearTimeout(timer);
    update("syncing");
    timer = setTimeout(() => void flush(), 350);
    return storage;
  }

  function flush(): Promise<CloudSyncStatus> {
    clearTimeout(timer);
    if (clearing || cleared) return Promise.resolve("conflict");
    if (inFlight) return inFlight;
    if (!enabled || status === "conflict" || status === "offline") return Promise.resolve(status);
    inFlight = (async () => {
      for (let cloud = local.readCloudState(); cloud?.pending; cloud = local.readCloudState()) {
        const revision = crypto.randomUUID();
        const snapshot = local.readSnapshot();
        if (local.recordCloudState({ ...cloud, attemptedRevision: revision }) === "changed") return update("conflict");
        try {
          await write(snapshot, cloud.baseRevision, revision);
        } catch (error) {
          return update(error instanceof ApiRequestError && error.status === 409 ? "conflict" : "offline");
        }
        const latest = local.readSnapshot();
        const pending = latest.messages !== snapshot.messages || latest.drafts !== snapshot.drafts;
        if (local.recordCloudState({ baseRevision: revision, pending }) === "changed") return update("conflict");
      }
      return update("synced");
    })().finally(() => {
      inFlight = undefined;
    });
    return inFlight;
  }

  async function connect(preferCloud = false, signal?: AbortSignal) {
    if (!enabled) return;
    update("syncing");
    try {
      const { session } = await requestJson<{ session: unknown }>(api, {
        headers,
        cache: "no-store",
        signal: AbortSignal.any([AbortSignal.timeout(8_000), ...(signal ? [signal] : [])]),
      });
      if (signal?.aborted) return;
      const remote = cloudSessionSchema.nullable().parse(session);
      const revision = remote?.revision ?? null;
      const cached = local.readCloudState();
      const snapshot = local.readSnapshot();
      const hasLocalChanges = cached?.pending ?? snapshot.messages.length > 0;

      if (!preferCloud && hasLocalChanges) {
        const matches = cached
          ? revision === cached.baseRevision || revision === cached.attemptedRevision
          : revision === null;
        if (!matches || local.recordCloudState({ baseRevision: revision, pending: true }) === "changed") {
          update("conflict");
          return;
        }
        schedule("available");
      } else if (
        local.replaceSnapshot(remote?.snapshot ?? emptySessionSnapshot, { baseRevision: revision, pending: false }) ===
        "changed"
      ) {
        update("conflict");
      } else {
        update("synced");
      }
    } catch {
      update("offline");
    }
  }

  return {
    initialStatus: local.initialStatus,
    get initialMessages() {
      return local.readSnapshot().messages;
    },
    connect,
    flush,
    readDraft: local.readDraft,
    saveDraft(id: string, record: AssistantSessionSnapshot["drafts"][string]) {
      return schedule(local.saveDraft(id, record));
    },
    saveMessages(messages: UIMessage[]) {
      return schedule(local.saveMessages(messages));
    },
    async clear(): Promise<LocalSessionStatus> {
      if (!enabled) return local.clear();
      if (clearing) return "unavailable";
      clearing = true;
      clearTimeout(timer);
      try {
        await inFlight;
        const cloud = local.readCloudState();
        if (status === "conflict") return "changed";
        if (!cloud) return "unavailable";
        const revision = crypto.randomUUID();
        update("syncing");
        await write(emptySessionSnapshot, cloud.baseRevision, revision);
        const result = local.replaceSnapshot(emptySessionSnapshot, { baseRevision: revision, pending: false });
        cleared = true;
        local.seal();
        update(result === "changed" ? "conflict" : "synced");
        return result === "changed" ? result : "available";
      } catch (error) {
        const conflict = error instanceof ApiRequestError && error.status === 409;
        update(conflict ? "conflict" : "offline");
        return conflict ? "changed" : "unavailable";
      } finally {
        clearing = false;
      }
    },
  };
}
