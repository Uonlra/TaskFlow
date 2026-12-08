import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { taskDraftToolName } from "@/features/assistant-chat/task-draft";

import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  listTasksPage: vi.fn(),
  streamText: vi.fn(),
  toUIMessageStream: vi.fn(),
}));

vi.mock("@/shared/lib/appwrite/server", () => ({ getCurrentAuthEnvelope: mocks.auth }));
vi.mock("@/shared/lib/appwrite/session", () => ({ getAppwriteSessionSecret: async () => "session" }));
vi.mock("@/shared/lib/appwrite/tasks", () => ({ listTasksPage: mocks.listTasksPage }));
vi.mock("@ai-sdk/openai", () => ({ createOpenAI: () => ({ chat: () => ({}) }) }));
vi.mock("ai", () => ({
  streamText: mocks.streamText,
  createUIMessageStreamResponse: () => new Response(),
  tool: (definition: unknown) => definition,
}));

function sendMessage(includeTasks: boolean, accountId = "account", previousParts?: object[]) {
  return POST(
    new Request("http://localhost/api/assistant-chat", {
      method: "POST",
      body: JSON.stringify({
        accountId,
        includeTasks,
        timeZone: "Asia/Shanghai",
        messages: [
          ...(previousParts ? [{ role: "assistant", parts: previousParts }] : []),
          { role: "user", parts: [{ type: "text", text: "今天先做什么？" }] },
        ],
      }),
    }),
  );
}

describe("assistant task context", () => {
  afterEach(() => vi.unstubAllEnvs());

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("ASSISTANT_CHAT_API_KEY", "test");
    vi.stubEnv("ASSISTANT_CHAT_MODEL", "test");
    mocks.auth.mockResolvedValue({ user: { id: "account" } });
    mocks.streamText.mockReturnValue({ toUIMessageStream: mocks.toUIMessageStream });
  });

  it("does not read tasks without opt-in", async () => {
    expect((await sendMessage(false)).status).toBe(200);
    expect(mocks.listTasksPage).not.toHaveBeenCalled();
    const { messageMetadata } = mocks.toUIMessageStream.mock.calls[0]![0];
    expect(messageMetadata({ part: { type: "start" } })).toBeUndefined();
  });

  it("sends only the planning fields from a bounded page of active tasks", async () => {
    mocks.listTasksPage.mockResolvedValue({
      total: 1,
      tasks: [
        {
          id: "task-report-id",
          title: "提交报告",
          status: "todo",
          priority: "high",
          dueDate: "2026-12-09",
          description: "private description",
        },
      ],
    });

    expect((await sendMessage(true)).status).toBe(200);
    expect(mocks.listTasksPage).toHaveBeenCalledWith(
      "session",
      expect.objectContaining({ status: "active", sort: "due_asc" }),
      1,
      30,
    );
    const { instructions } = mocks.streamText.mock.calls[0]![0];
    expect(instructions).toContain("提交报告");
    expect(instructions).toContain("2026-12-09");
    expect(instructions).toContain("[[task:1]]");
    expect(instructions).not.toContain("private description");
    expect(instructions).not.toContain("task-report-id");
    const { messageMetadata } = mocks.toUIMessageStream.mock.calls[0]![0];
    expect(messageMetadata({ part: { type: "start" } })).toEqual({
      taskReferences: [{ id: "task-report-id", title: "提交报告" }],
    });
  });

  it("keeps the previous answer while dropping references tied to the previous task snapshot", async () => {
    expect((await sendMessage(false, "account", [{ type: "text", text: "先做提交报告[[task:1]]。" }])).status).toBe(
      200,
    );
    const { messages } = mocks.streamText.mock.calls[0]![0];
    expect(messages[0]).toEqual({ role: "assistant", content: "先做提交报告。" });
  });

  it("creates distinct confirmation keys for drafts and passes only proposed titles back to the model", async () => {
    await sendMessage(false);
    const { tools } = mocks.streamText.mock.calls[0]![0];
    const fields = { title: "准备汇报", description: "列出三个重点", priority: "high", dueDate: "" };
    const output = tools[taskDraftToolName].execute({ drafts: [fields, fields] });
    expect(output.drafts[0]).toMatchObject({ ...fields, id: expect.any(String) });
    expect(output.drafts[0].id).not.toEqual(output.drafts[1].id);
    expect(mocks.listTasksPage).not.toHaveBeenCalled();

    expect((await sendMessage(false, "account", [{ type: `tool-${taskDraftToolName}`, output }])).status).toBe(200);
    const { messages } = mocks.streamText.mock.calls[1]![0];
    expect(messages[0].content).toContain("准备汇报");
    expect(messages[0].content).not.toContain("列出三个重点");
    expect(messages[0].content).not.toContain(output.drafts[0].id);
  });

  it("rejects a chat left open under a different account before reading or sending data", async () => {
    expect((await sendMessage(true, "previous-account")).status).toBe(403);
    expect(mocks.listTasksPage).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
  });
});
