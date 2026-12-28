import type { AssistantSession, SyncDecision } from "./assistant-session";
import type { AssistantSessionSnapshot } from "./session-snapshot";

const foregroundInterval = 20_000;

export function observeAssistantSession(
  session: AssistantSession,
  canApply: (snapshot?: AssistantSessionSnapshot) => SyncDecision,
  onUpdate: () => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let followUp: ReturnType<typeof setTimeout> | undefined;
  let checking = false;
  let queued = false;
  let checkCloud = false;
  let deferred: AssistantSessionSnapshot | undefined;

  function schedule(cloud: boolean, delay = 100) {
    if (signal.aborted || document.hidden) return;
    checkCloud ||= cloud;
    queued = true;
    if (checking) return;
    clearTimeout(timer);
    timer = setTimeout(() => void check(), delay);
  }

  async function check() {
    if (signal.aborted || document.hidden) return;
    if (!canApply(deferred)) {
      // Wait locally for an edit, reply or task save to finish. Don't poll while busy.
      schedule(false, 1000);
      return;
    }
    const cloud = checkCloud;
    queued = checkCloud = false;
    deferred = undefined;
    checking = true;
    try {
      const result = await session.refresh({
        signal,
        storageOnly: !cloud,
        canApply(snapshot) {
          const decision = !document.hidden && canApply(snapshot);
          if (decision) return decision;
          deferred = snapshot;
          return false;
        },
      });
      if (signal.aborted) return;
      if (result === "updated") onUpdate();
      if (result === "deferred") {
        queued = true;
        checkCloud ||= cloud;
      }
    } finally {
      checking = false;
      if (queued) schedule(false, deferred ? 1000 : 250);
    }
  }

  function wake() {
    if (document.hidden) return;
    deferred = undefined;
    schedule(true);
    // Switching tabs can precede the previous page's final PUT, particularly on a slow network.
    clearTimeout(followUp);
    if (session.cloudEnabled) followUp = setTimeout(() => schedule(true), 2_000);
  }
  function visibility() {
    if (!document.hidden) return wake();
    clearTimeout(timer);
    clearTimeout(followUp);
    session.flushPending();
  }
  function storage(event: StorageEvent) {
    if (event.key !== session.storageKey && event.key !== null) return;
    deferred = undefined;
    schedule(false);
  }

  window.addEventListener("storage", storage);
  window.addEventListener("focus", wake);
  window.addEventListener("online", wake);
  window.addEventListener("pageshow", wake);
  document.addEventListener("visibilitychange", visibility);
  // Local tabs notify each other through storage. Other devices have no shared browser events.
  const interval = session.cloudEnabled ? setInterval(() => schedule(true), foregroundInterval) : undefined;
  return () => {
    controller.abort();
    clearTimeout(timer);
    clearTimeout(followUp);
    clearInterval(interval);
    window.removeEventListener("storage", storage);
    window.removeEventListener("focus", wake);
    window.removeEventListener("online", wake);
    window.removeEventListener("pageshow", wake);
    document.removeEventListener("visibilitychange", visibility);
  };
}
