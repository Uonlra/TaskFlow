import type { UIMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openLocalAssistantSession } from "./local-session";
import { taskDraftToolName } from "./task-draft";

const fields = { title: "写汇报", description: "整理资料", priority: "high", dueDate: "2026-12-11" } as const;
const draftId = "ece0502d-a122-4fe9-991e-1dcbc2c555d8";
const messages = [
  { id: "prompt", role: "user", parts: [{ type: "text", text: "准备周五汇报" }] },
  {
    id: "reply",
    role: "assistant",
    parts: [
      { type: "text", text: "先梳理材料[[task:1]]。" },
      {
        type: `tool-${taskDraftToolName}`,
        toolCallId: "proposal",
        state: "output-available",
        input: { drafts: [fields] },
        output: { drafts: [{ ...fields, id: draftId }] },
      },
    ],
    metadata: {
      taskReferences: [{ id: "existing-task", title: "梳理材料", eventId: "progress-check" }],
      evolutionSummary: {
        taskTitle: "写汇报",
        query: { taskId: "existing-task", scope: { type: "mainline" } },
        line: "仅主线",
        throughDate: "2026-12-11",
        timeZone: "Asia/Shanghai",
        hasHistory: true,
        totalEvents: 1,
        events: [
          {
            reference: "[[task:1]]",
            occurredAt: "2026-12-10T01:00:00.000Z",
            title: "记录进展",
            detail: "梳理材料",
            kind: "mainline",
          },
        ],
      },
    },
  },
] satisfies UIMessage[];

describe("local assistant session", () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("restores real reply parts and the original key and fields of a pending save", () => {
    const session = openLocalAssistantSession("account-a");
    session.saveMessages(messages);
    const record = { fields: { ...fields, title: "已编辑的汇报" }, state: { status: "saving" } } as const;
    session.saveDraft(draftId, record);

    const restored = openLocalAssistantSession("account-a");
    expect(restored.initialMessages).toEqual(messages);
    expect(restored.readDraft(draftId)).toEqual(record);
    expect(openLocalAssistantSession("account-b").initialMessages).toEqual([]);
    expect(openLocalAssistantSession("account-b").readDraft(draftId)).toBeUndefined();
  });

  it("does not allow a stale tab to overwrite or clear a newer snapshot", () => {
    const active = openLocalAssistantSession("account-a");
    const stale = openLocalAssistantSession("account-a");
    active.saveMessages(messages);

    expect(stale.saveMessages([])).toBe("changed");
    expect(stale.clear()).toBe("changed");
    expect(openLocalAssistantSession("account-a").initialMessages).toEqual(messages);
  });

  it("does not restore cleared drafts or let pending writes recreate a cleared session", () => {
    const session = openLocalAssistantSession("account-a");
    session.saveMessages(messages);
    session.saveDraft(draftId, { fields, state: { status: "discarded" } });
    expect(session.clear()).toBe("available");
    session.saveMessages(messages);

    const restored = openLocalAssistantSession("account-a");
    expect(restored.initialMessages).toEqual([]);
    expect(restored.readDraft(draftId)).toBeUndefined();
  });
});
