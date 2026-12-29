import type { UIMessage } from "ai";

import { ApiRequestError, requestJson } from "@/shared/lib/api/client";

import type { ThreadAction } from "./conversation-history";
import { openLocalAssistantSession, type LocalSessionStatus } from "./local-session";
import {
  cloudSessionSchema,
  emptySessionSnapshot,
  originalThreadId,
  type AssistantSessionSnapshot,
} from "./session-snapshot";

export type CloudSyncStatus = "local" | "syncing" | "synced" | "offline" | "conflict" | "full";
export type AssistantSession = ReturnType<typeof createAssistantSession>;
export type SyncDecision = boolean | "keep-thread";
type RefreshOptions = {
  signal: AbortSignal;
  storageOnly?: boolean;
  canApply?: (snapshot: AssistantSessionSnapshot) => SyncDecision;
};

const writeTimeout = 15_000;
const writeDelay = 350;

export function createAssistantSession(accountId: string, enabled: boolean, report: (status: CloudSyncStatus) => void) {
  const local = openLocalAssistantSession(accountId);
  const api = "/api/assistant-chat/session";
  const headers = { "X-TaskFlow-Account-Id": accountId };
  let status: CloudSyncStatus = enabled ? "syncing" : "local";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<CloudSyncStatus> | undefined;
  let clearing = false;
  let cleared = false;
  let storageConflict = false;
  let editedHere = false;
  let messageVersion = 0;
  let draftVersion = 0;
  let size: { version: number; bytes: number } | undefined;
  const savingDrafts = new Set<string>();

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
      signal: AbortSignal.timeout(writeTimeout),
    });
    if (response.revision !== revision) throw new Error("会话确认无效。");
  }

  function schedule(storage: LocalSessionStatus) {
    editedHere = true;
    if (storage === "changed") storageConflict = true;
    if (!enabled || cleared) return storage;
    if (storage === "changed") update("conflict");
    if (status === "conflict" || status === "offline" || clearing) return storage;
    clearTimeout(timer);
    update("syncing");
    timer = setTimeout(() => void flush(), writeDelay);
    return storage;
  }

  function flush(): Promise<CloudSyncStatus> {
    clearTimeout(timer);
    timer = undefined;
    if (clearing || cleared) return Promise.resolve("conflict");
    if (inFlight) return inFlight;
    if (!enabled || status === "conflict" || status === "offline") return Promise.resolve(status);
    inFlight = (async () => {
      for (let cloud = local.readCloudState(); cloud?.pending; cloud = local.readCloudState()) {
        const revision = crypto.randomUUID();
        const version = local.version;
        const snapshot = local.readSnapshot();
        const attempt = { ...cloud, attemptedRevision: revision, pendingSince: Date.now() };
        if (local.recordCloudState(attempt) === "changed") return update("conflict");
        try {
          await write(snapshot, cloud.baseRevision, revision);
        } catch (error) {
          // Release the writer immediately on failure, keeping the id of a possibly committed PUT.
          local.recordCloudState({ ...attempt, pendingSince: undefined });
          if (error instanceof ApiRequestError && error.status === 413) return update("full");
          return update(error instanceof ApiRequestError && error.status === 409 ? "conflict" : "offline");
        }
        const pending = version !== local.version;
        if (local.recordCloudState({ baseRevision: revision, pending }) === "changed") return update("conflict");
      }
      editedHere = false;
      return update("synced");
    })().finally(() => {
      inFlight = undefined;
    });
    return inFlight;
  }

  async function readRemote(signal?: AbortSignal, revision?: string | null) {
    const path = revision ? api + "?revision=" + encodeURIComponent(revision) : api;
    const data = await requestJson<{ session?: unknown; unchanged?: boolean }>(path, {
      headers,
      cache: "no-store",
      signal: AbortSignal.any([AbortSignal.timeout(8_000), ...(signal ? [signal] : [])]),
    });
    if (revision && data.unchanged === true) return undefined;
    return cloudSessionSchema.nullable().parse(data.session);
  }

  function hasPendingChanges() {
    const snapshot = local.readSnapshot();
    return (
      local.readCloudState()?.pending ??
      (editedHere ||
        snapshot.messages.length > 0 ||
        Boolean(snapshot.history?.length) ||
        Object.keys(snapshot.drafts).length > 0)
    );
  }

  // A tab that observes another tab's pending snapshot may display it, but must not race its PUT.
  // If the writer closes mid-request, the next foreground check can recover the pending edit.
  function anotherTabWriting() {
    const started = local.readCloudState()?.pendingSince;
    return !editedHere && started !== undefined && Date.now() - started < writeTimeout + writeDelay;
  }

  function resumeWrite(revision: string | null) {
    const cached = local.readCloudState();
    const matches = cached
      ? revision === cached.baseRevision || revision === cached.attemptedRevision
      : revision === null;
    if (
      !matches ||
      local.recordCloudState({ baseRevision: revision, pending: true, pendingSince: Date.now() }) === "changed"
    ) {
      update("conflict");
      return;
    }
    update("syncing");
    schedule("available");
  }

  async function connect(preferCloud = false, signal?: AbortSignal) {
    if (!enabled) return;
    const version = local.version;
    update("syncing");
    try {
      const cachedRevision = !preferCloud && !hasPendingChanges() ? local.readCloudState()?.baseRevision : undefined;
      const remote = await readRemote(signal, cachedRevision);
      if (signal?.aborted || local.version !== version || clearing || cleared) return;
      const external = local.readExternal();
      if (external && !editedHere) {
        external.accept();
        update(external.value.cloud?.pending ? "syncing" : "synced");
        return;
      }
      if (remote === undefined) {
        update("synced");
        return;
      }
      const revision = remote?.revision ?? null;
      if (!preferCloud && hasPendingChanges()) {
        if (anotherTabWriting()) return;
        resumeWrite(revision);
        return;
      }
      const result = local.replaceSnapshot(remote?.snapshot ?? emptySessionSnapshot, {
        baseRevision: revision,
        pending: false,
      });
      if (result !== "changed") {
        editedHere = false;
        storageConflict = false;
      }
      update(result === "changed" ? "conflict" : "synced");
    } catch {
      if (!signal?.aborted) update("offline");
    }
  }

  // Only invalidate the views whose initial values are owned by the chat runtime or a form.
  function applied(previous: AssistantSessionSnapshot, decision?: SyncDecision) {
    if (decision === "keep-thread") local.viewThread(previous.id ?? originalThreadId);
    const current = local.readSnapshot();
    if (JSON.stringify(previous.messages) !== JSON.stringify(current.messages)) messageVersion++;
    if (JSON.stringify(previous.drafts) !== JSON.stringify(current.drafts)) draftVersion++;
    return "updated" as const;
  }

  function busy() {
    return Boolean(timer || inFlight || savingDrafts.size);
  }

  async function refresh({ signal, storageOnly, canApply }: RefreshOptions) {
    if (signal.aborted || cleared || clearing || storageConflict || status === "conflict" || status === "full") return;
    if (busy()) return "deferred";
    const previous = local.readSnapshot();
    const external = local.readExternal();
    if (external) {
      if (enabled && editedHere && hasPendingChanges()) {
        update("conflict");
        return;
      }
      const decision = canApply?.(external.value);
      if (decision === false) return "deferred";
      external.accept();
      if (enabled) update(external.value.cloud?.pending ? (anotherTabWriting() ? "syncing" : "offline") : "synced");
      return applied(previous, decision);
    }
    if (storageOnly || !enabled || anotherTabWriting()) return;
    const version = local.version;
    const pending = hasPendingChanges();
    const revision = local.readCloudState()?.baseRevision;
    const stale = () => signal.aborted || cleared || clearing || local.version !== version || busy();
    try {
      const remote = await readRemote(signal, pending ? undefined : revision);
      if (stale()) return;
      if (local.readExternal()) return "deferred";
      if (pending) {
        resumeWrite(remote?.revision ?? null);
        return;
      }
      if (remote === undefined || revision === (remote?.revision ?? null)) {
        if (status !== "synced") update("synced");
        return;
      }
      const incoming = remote?.snapshot ?? emptySessionSnapshot;
      const decision = canApply?.(incoming);
      if (decision === false) return "deferred";
      const result = local.replaceSnapshot(incoming, { baseRevision: remote?.revision ?? null, pending: false });
      if (result === "changed") return "deferred";
      update("synced");
      return applied(previous, decision);
    } catch {
      if (!stale()) update("offline");
    }
  }

  return {
    initialStatus: local.initialStatus,
    storageKey: local.storageKey,
    cloudEnabled: enabled,
    get messageVersion() {
      return messageVersion;
    },
    get draftVersion() {
      return draftVersion;
    },
    get snapshotBytes() {
      if (size?.version !== local.version) {
        size = { version: local.version, bytes: new Blob([JSON.stringify(local.readSnapshot())]).size };
      }
      return size.bytes;
    },
    get initialMessages() {
      return local.readSnapshot().messages;
    },
    get threadId() {
      return local.threadId;
    },
    readSnapshot: local.readSnapshot,
    viewThread: local.viewThread,
    changeThread(action: ThreadAction) {
      return schedule(local.changeThread(action));
    },
    connect,
    refresh,
    flushPending() {
      if (timer) void flush();
    },
    flush,
    readDraft: local.readDraft,
    saveDraft(id: string, record: AssistantSessionSnapshot["drafts"][string], threadId?: string) {
      if (record.state.status === "saving") savingDrafts.add(id);
      else savingDrafts.delete(id);
      return schedule(local.saveDraft(id, record, threadId));
    },
    saveMessages(messages: UIMessage[], threadId?: string) {
      return schedule(local.saveMessages(messages, threadId));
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
