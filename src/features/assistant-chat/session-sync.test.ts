// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAssistantSession } from "./assistant-session";
import { observeAssistantSession } from "./session-sync";

describe("assistant page lifecycle", () => {
  let dispose: () => void;
  let hidden: boolean;
  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  });
  afterEach(() => {
    dispose?.();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function watch(cloud = true) {
    const session = createAssistantSession("account", cloud, vi.fn());
    const refresh = vi.spyOn(session, "refresh").mockResolvedValue(undefined);
    const flush = vi.spyOn(session, "flushPending");
    const canApply = vi.fn(() => true);
    const update = vi.fn();
    dispose = observeAssistantSession(session, canApply, update);
    return { refresh, flush, canApply, update, key: session.storageKey };
  }

  it("flushes on hide, stays quiet in the background, and coalesces a burst of wake events", async () => {
    const { flush, refresh } = watch();
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(flush).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).not.toHaveBeenCalled();
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    for (const event of ["focus", "pageshow", "online"]) window.dispatchEvent(new Event(event));
    await vi.advanceTimersByTimeAsync(110);
    expect(refresh).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledWith(expect.objectContaining({ storageOnly: false }));
    // Recheck in case the other tab's last write landed just after the initial GET.
    await vi.advanceTimersByTimeAsync(2_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(18_000);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("ignores other accounts, waits for editing to finish, and listens locally without polling", async () => {
    const { refresh, canApply, update, key } = watch(false);
    window.dispatchEvent(new StorageEvent("storage", { key: key + "-other" }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(refresh).not.toHaveBeenCalled();
    canApply.mockReturnValue(false);
    refresh.mockResolvedValueOnce("updated");
    window.dispatchEvent(new StorageEvent("storage", { key }));
    await vi.advanceTimersByTimeAsync(500);
    expect(refresh).not.toHaveBeenCalled();
    canApply.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(refresh).toHaveBeenCalledWith(expect.objectContaining({ storageOnly: true }));
    expect(update).toHaveBeenCalledOnce();
  });

  it("queues events during a slow check and aborts all work on unmount", async () => {
    const { refresh, update, key } = watch();
    let release!: () => void;
    refresh.mockImplementationOnce(
      () =>
        new Promise<"updated">((resolve) => {
          release = () => resolve("updated");
        }),
    );
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(110);
    window.dispatchEvent(new StorageEvent("storage", { key }));
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(200);
    expect(refresh).toHaveBeenCalledOnce();
    release();
    await vi.advanceTimersByTimeAsync(260);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refresh.mock.calls[1][0].storageOnly).toBe(false);
    expect(update).toHaveBeenCalledOnce();
    dispose();
    expect(refresh.mock.calls[1][0].signal.aborted).toBe(true);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(50_000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
