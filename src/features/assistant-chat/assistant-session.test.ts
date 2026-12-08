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
    vi.resetAllMocks();
    vi.unstubAllGlobals();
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
