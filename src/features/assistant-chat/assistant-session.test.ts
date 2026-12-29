import type { UIMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiRequestError, requestJson } from "@/shared/lib/api/client";

import { createAssistantSession } from "./assistant-session";
import { openLocalAssistantSession } from "./local-session";
import type { AssistantSessionSnapshot } from "./session-snapshot";
import { taskDraftToolName } from "./task-draft";

vi.mock("@/shared/lib/api/client", async (load) => ({
  ...(await load<typeof import("@/shared/lib/api/client")>()),
  requestJson: vi.fn(),
}));

const id = "a2437c69-d3d8-4944-8158-b4ec6fdee334";
const fields = { title: "确认草稿", description: "", dueDate: "", priority: "medium" } as const;
const proposal: UIMessage[] = [
  {
    id: "proposal",
    role: "assistant",
    parts: [
      {
        type: `tool-${taskDraftToolName}`,
        toolCallId: "call",
        state: "output-available",
        input: { drafts: [fields] },
        output: { drafts: [{ ...fields, id }] },
      },
    ],
  },
];

function localStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
    removeItem: (key: string) => map.delete(key),
  };
}

describe("cross-device assistant sessions", () => {
  let cloud: { revision: string; snapshot: AssistantSessionSnapshot } | null;
  let loseResponse: boolean;

  beforeEach(() => {
    cloud = null;
    loseResponse = false;
    vi.stubGlobal("localStorage", localStorage());
    vi.mocked(requestJson).mockImplementation(async (_path, options) => {
      if (options?.method !== "PUT") return { session: cloud };
      const { baseRevision, ...next } = options.body as NonNullable<typeof cloud> & { baseRevision: string | null };
      if ((cloud?.revision ?? null) !== baseRevision) throw new ApiRequestError("conflict", 409);
      cloud = next;
      if (loseResponse) throw new TypeError("connection lost after commit");
      return { revision: next.revision };
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
    vi.unstubAllGlobals();
  });

  it("reuses a clean cached transcript on startup but always downloads a forced cloud restore", async () => {
    const writer = createAssistantSession("account", true, vi.fn());
    await writer.connect();
    writer.saveMessages(proposal);
    await writer.flush();
    const revision = cloud?.revision;
    expect(revision).toBeTruthy();
    vi.mocked(requestJson).mockResolvedValueOnce({ unchanged: true });
    const status = vi.fn();
    const reader = createAssistantSession("account", true, status);
    await reader.connect();
    expect(vi.mocked(requestJson).mock.calls.at(-1)?.[0]).toBe(`/api/assistant-chat/session?revision=${revision}`);
    expect(reader.initialMessages).toEqual(proposal);
    expect(status).toHaveBeenLastCalledWith("synced");
    await reader.connect(true);
    expect(vi.mocked(requestJson).mock.calls.at(-1)?.[0]).toBe("/api/assistant-chat/session");
    expect(reader.initialMessages).toEqual(proposal);
  });

  it("observes another tab's pending draft even at startup, without a second PUT or reload", async () => {
    vi.useFakeTimers();
    const signal = new AbortController().signal;
    const writer = createAssistantSession("account", true, vi.fn());
    await writer.connect();
    const reader = createAssistantSession("account", true, vi.fn());
    await reader.connect();
    writer.saveMessages(proposal);
    writer.saveDraft(id, { fields, state: { status: "editing" } });
    expect(await reader.refresh({ signal, storageOnly: true })).toBe("updated");
    expect(reader.readDraft(id)?.fields).toEqual(fields);
    expect(reader.messageVersion).toBe(1);
    const newTab = createAssistantSession("account", true, vi.fn());
    await newTab.connect();
    await reader.refresh({ signal });
    await vi.advanceTimersByTimeAsync(500);
    for (const tab of [reader, newTab]) {
      await tab.refresh({ signal, storageOnly: true });
      expect(tab.readSnapshot()).toEqual(writer.readSnapshot());
    }
    expect(reader.messageVersion).toBe(1);
    expect(reader.draftVersion).toBe(1);
    expect(vi.mocked(requestJson).mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(1);
  });

  it("keeps a newer same-browser snapshot if an initial cloud request finishes late", async () => {
    const writer = createAssistantSession("account", true, vi.fn());
    await writer.connect();
    const reader = createAssistantSession("account", true, vi.fn());
    const loading = reader.connect();
    writer.saveMessages(proposal);
    await loading;
    expect(reader.initialMessages).toEqual(proposal);
    await writer.flush();
    await reader.refresh({ signal: new AbortController().signal });
    expect(reader.readSnapshot()).toEqual(writer.readSnapshot());
  });

  it("ignores an outdated GET after a local edit, even after its PUT has completed", async () => {
    const session = createAssistantSession("account", true, vi.fn());
    await session.connect();
    session.saveMessages(proposal);
    await session.flush();
    const stale = cloud;
    let release!: () => void;
    vi.mocked(requestJson).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ session: stale });
        }),
    );
    const loading = session.refresh({ signal: new AbortController().signal });
    session.saveDraft(id, { fields, state: { status: "editing" } });
    await session.flush();
    release();
    expect(await loading).toBeUndefined();
    expect(session.readDraft(id)?.fields.title).toBe(fields.title);
    expect(session.readSnapshot()).toEqual(cloud?.snapshot);
  });

  it("queues a pull during task creation and abandons an unmounted view's response", async () => {
    const session = createAssistantSession("account", true, vi.fn());
    await session.connect();
    session.saveMessages(proposal);
    session.saveDraft(id, { fields, state: { status: "saving" } });
    await session.flush();
    const controller = new AbortController();
    const signal = controller.signal;
    expect(await session.refresh({ signal })).toBe("deferred");
    session.saveDraft(id, { fields, state: { status: "saved", title: fields.title, taskId: "done" } });
    await session.flush();
    vi.mocked(requestJson).mockResolvedValueOnce({ session: null });
    const pull = session.refresh({ signal });
    controller.abort();
    await pull;
    expect(session.readDraft(id)?.state.status).toBe("saved");
  });

  it("automatically recovers offline edits but never overwrites a newer remote version", async () => {
    const signal = new AbortController().signal;
    const status = vi.fn();
    const session = createAssistantSession("account", true, status);
    await session.connect();
    session.saveMessages(proposal);
    vi.mocked(requestJson).mockRejectedValueOnce(new TypeError("offline"));
    expect(await session.flush()).toBe("offline");
    await session.refresh({ signal });
    expect(await session.flush()).toBe("synced");
    expect(cloud?.snapshot.messages).toEqual(proposal);
    session.saveDraft(id, { fields, state: { status: "editing" } });
    vi.mocked(requestJson).mockRejectedValueOnce(new TypeError("offline"));
    await session.flush();
    cloud = { revision: crypto.randomUUID(), snapshot: { messages: [], drafts: {} } };
    await session.refresh({ signal });
    expect(status).toHaveBeenLastCalledWith("conflict");
    await session.refresh({ signal });
    expect(session.readDraft(id)?.fields).toEqual(fields);
    expect(cloud.snapshot.drafts).toEqual({});
  });

  it("keeps a tab-specific thread selected without writing back the new navigation", async () => {
    const reader = createAssistantSession("account", false, vi.fn());
    const writer = createAssistantSession("account", false, vi.fn());
    writer.saveMessages(proposal);
    writer.changeThread({ type: "new" });
    writer.saveMessages([{ id: "next", role: "user", parts: [{ type: "text", text: "新对话" }] }]);
    const signal = new AbortController().signal;
    expect(await reader.refresh({ signal, canApply: () => "keep-thread" })).toBe("updated");
    expect(reader.threadId).toBe("main");
    expect(reader.initialMessages).toEqual(proposal);
    expect(reader.readSnapshot().history?.[0].id).toBe(writer.threadId);
    expect(openLocalAssistantSession("account").threadId).toBe(writer.threadId);
    expect(requestJson).not.toHaveBeenCalled();
  });

  it("migrates local drafts once and restores edits on another device using the same confirmation ID", async () => {
    const legacy = openLocalAssistantSession("account");
    legacy.saveMessages(proposal);
    legacy.saveDraft(id, { fields: { ...fields, title: "本机修改" }, state: { status: "editing" } });
    const first = createAssistantSession("account", true, vi.fn());
    await first.connect();
    expect(await first.flush()).toBe("synced");

    vi.stubGlobal("localStorage", localStorage());
    const second = createAssistantSession("account", true, vi.fn());
    await second.connect();
    expect(second.initialMessages).toEqual(proposal);
    expect(second.readDraft(id)?.fields.title).toBe("本机修改");
  });

  it("keeps local changes when the device is stale and lets the user load the newer cloud version", async () => {
    const first = createAssistantSession("account", true, vi.fn());
    await first.connect();
    first.saveMessages(proposal);
    await first.flush();
    const browserA = globalThis.localStorage;

    vi.stubGlobal("localStorage", localStorage());
    const second = createAssistantSession("account", true, vi.fn());
    await second.connect();
    second.saveDraft(id, { fields: { ...fields, title: "设备 B 更新" }, state: { status: "editing" } });
    await second.flush();

    vi.stubGlobal("localStorage", browserA);
    first.saveDraft(id, { fields: { ...fields, title: "设备 A 的本机改动" }, state: { status: "editing" } });
    expect(await first.flush()).toBe("conflict");
    expect(first.readDraft(id)?.fields.title).toBe("设备 A 的本机改动");
    expect(cloud?.snapshot.drafts[id]?.fields.title).toBe("设备 B 更新");
    await first.connect(true);
    expect(first.readDraft(id)?.fields.title).toBe("设备 B 更新");
  });

  it("recognizes its own committed revision after losing the sync response", async () => {
    const first = createAssistantSession("account", true, vi.fn());
    await first.connect();
    first.saveMessages(proposal);
    loseResponse = true;
    expect(await first.flush()).toBe("offline");
    const committedRevision = cloud?.revision;

    loseResponse = false;
    const restored = createAssistantSession("account", true, vi.fn());
    await restored.connect();
    expect(await restored.flush()).toBe("synced");
    expect(cloud?.revision).not.toBe(committedRevision);
    expect(restored.initialMessages).toEqual(proposal);
  });

  it("keeps threads and their edits separate, including a delayed task confirmation after switching", async () => {
    const session = createAssistantSession("account", true, vi.fn());
    await session.connect();
    const firstId = session.threadId;
    session.saveMessages(proposal, firstId);
    session.saveDraft(id, { fields, state: { status: "saving" } }, firstId);
    expect(session.changeThread({ type: "new" })).toBe("available");
    const secondId = session.threadId;
    expect(secondId).not.toBe(firstId);
    session.saveMessages([{ id: "question", role: "user", parts: [{ type: "text", text: "第二次讨论" }] }], secondId);
    session.saveDraft(id, { fields, state: { status: "saved", taskId: "saved", title: fields.title } }, firstId);
    expect(session.readDraft(id)).toBeUndefined();
    session.changeThread({ type: "rename", id: firstId, title: "草稿讨论" });
    expect(await session.flush()).toBe("synced");
    const anotherDevice = createAssistantSession("account", true, vi.fn());
    await anotherDevice.connect();
    expect(anotherDevice.readSnapshot().history?.[0].title).toBe("草稿讨论");
    anotherDevice.changeThread({ type: "open", id: firstId });
    expect(anotherDevice.initialMessages).toEqual(proposal);
    expect(anotherDevice.readDraft(id)?.state.status).toBe("saved");
    anotherDevice.changeThread({ type: "delete", id: firstId });
    anotherDevice.saveMessages(proposal, firstId);
    anotherDevice.saveDraft(id, { fields, state: { status: "editing" } }, firstId);
    expect(anotherDevice.initialMessages).toEqual([]);
    expect(anotherDevice.readDraft(id)).toBeUndefined();
    expect(await anotherDevice.flush()).toBe("synced");
    expect(cloud?.snapshot.history?.map(({ id }) => id)).toEqual([secondId]);
  });

  it("does not lose a rename made while the cloud write is pending", async () => {
    const session = createAssistantSession("account", true, vi.fn());
    await session.connect();
    session.saveMessages(proposal);
    const syncing = session.flush();
    session.changeThread({ type: "rename", id: session.threadId, title: "修订后的标题" });
    await syncing;
    expect(cloud?.snapshot.title).toBe("修订后的标题");
  });

  it("keeps a cloud revision after clearing so an old local copy cannot republish the conversation", async () => {
    const first = createAssistantSession("account", true, vi.fn());
    await first.connect();
    first.saveMessages(proposal);
    await first.flush();
    expect(await first.clear()).toBe("available");

    vi.stubGlobal("localStorage", localStorage());
    openLocalAssistantSession("account").saveMessages(proposal);
    const status = vi.fn();
    const stale = createAssistantSession("account", true, status);
    await stale.connect();
    expect(status).toHaveBeenLastCalledWith("conflict");
    expect(cloud?.snapshot.messages).toEqual([]);
  });
});
