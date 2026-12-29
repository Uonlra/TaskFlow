import { beforeEach, describe, expect, it, vi } from "vitest";

import { taskDraftToolName } from "@/features/assistant-chat/task-draft";
import type { TaskEvolutionFilters } from "@/features/assistant-chat/task-evolution-filters";
import { AppwriteRequestError } from "@/shared/lib/appwrite/request";

import { graphFixture } from "../../../../test/fixtures/task-evolution";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getTask: vi.fn(),
  listPlanningTasks: vi.fn(),
  streamText: vi.fn(),
  toUIMessageStream: vi.fn(),
  readDeepSeekKey: vi.fn(),
  createOpenAI: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/appwrite/server", () => ({ getCurrentAuthEnvelope: mocks.auth }));
vi.mock("@/shared/lib/appwrite/session", () => ({ getAppwriteSessionSecret: async () => "session" }));
vi.mock("@/shared/lib/appwrite/tasks", () => ({ getTask: mocks.getTask, listPlanningTasks: mocks.listPlanningTasks }));
vi.mock("@/features/assistant-chat/deepseek-key-repository", () => ({ readDeepSeekKey: mocks.readDeepSeekKey }));
vi.mock("@ai-sdk/openai", () => ({ createOpenAI: mocks.createOpenAI }));
vi.mock("ai", () => ({
  APICallError: { isInstance: (error: unknown) => error instanceof Error && "statusCode" in error },
  streamText: mocks.streamText,
  createUIMessageStreamResponse: () => new Response(),
  tool: (definition: unknown) => definition,
}));

function sendMessage(
  includeTasks: boolean,
  accountId = "account",
  previousParts?: object[],
  focusedTaskId?: string,
  focusedEvolutionTaskId?: string,
  evolutionFilters?: TaskEvolutionFilters,
  compareBranchId?: string,
) {
  return postMessage(
    { accountId, includeTasks, focusedTaskId, focusedEvolutionTaskId, evolutionFilters, compareBranchId },
    previousParts,
  );
}

function postMessage(fields: object, previousParts?: object[], signal?: AbortSignal) {
  return POST(
    new Request("http://localhost/api/assistant-chat", {
      method: "POST",
      signal,
      body: JSON.stringify({
        accountId: "account",
        includeTasks: true,
        ...fields,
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
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.readDeepSeekKey.mockResolvedValue("fixture-key");
    mocks.createOpenAI.mockReturnValue({ chat: () => ({}) });
    mocks.auth.mockResolvedValue({ user: { id: "account" } });
    mocks.streamText.mockReturnValue({ toUIMessageStream: mocks.toUIMessageStream });
  });

  it("reads the active account key per request and stops sending when it is removed", async () => {
    mocks.readDeepSeekKey
      .mockResolvedValueOnce("fixture-a")
      .mockResolvedValueOnce("fixture-b")
      .mockResolvedValueOnce(null);
    expect((await sendMessage(false)).status).toBe(200);
    mocks.auth.mockResolvedValue({ user: { id: "second-account" } });
    expect((await sendMessage(false, "second-account")).status).toBe(200);
    expect(mocks.readDeepSeekKey.mock.calls).toEqual([["account"], ["second-account"]]);
    expect(mocks.createOpenAI.mock.calls.map(([options]) => [options.apiKey, options.baseURL])).toEqual([
      ["fixture-a", "https://api.deepseek.com"],
      ["fixture-b", "https://api.deepseek.com"],
    ]);
    const missing = await sendMessage(false, "second-account");
    expect(missing.status).toBe(412);
    expect(await missing.json()).toMatchObject({ code: "key_missing" });
    expect(mocks.createOpenAI).toHaveBeenCalledTimes(2);
    expect((await sendMessage(false, "account")).status).toBe(403);
    expect(mocks.readDeepSeekKey).toHaveBeenCalledTimes(3);
  });

  it("sends a recoverable error code for provider failures without exposing provider request details", async () => {
    await sendMessage(false);
    const { onError } = mocks.toUIMessageStream.mock.calls[0]![0];
    for (const [statusCode, code] of [
      [401, "key_invalid"],
      [402, "balance_insufficient"],
      [429, "rate_limited"],
      [503, "provider_unavailable"],
    ] as const) {
      const failure = onError(Object.assign(new Error("provider request with private fields"), { statusCode }));
      expect(JSON.parse(failure)).toMatchObject({ code });
      expect(failure).not.toContain("private fields");
    }
  });

  it("does not read tasks without opt-in", async () => {
    expect((await sendMessage(false)).status).toBe(200);
    expect(mocks.listPlanningTasks).not.toHaveBeenCalled();
    expect(mocks.getTask).not.toHaveBeenCalled();
    const { messageMetadata } = mocks.toUIMessageStream.mock.calls[0]![0];
    expect(messageMetadata({ part: { type: "start" } })).toBeUndefined();
  });

  it("marks truncated responses for continuation without exposing usage or provider metadata", async () => {
    await sendMessage(false);
    const { messageMetadata } = mocks.toUIMessageStream.mock.calls[0][0];
    expect(messageMetadata({ part: { type: "finish", finishReason: "length", providerMetadata: "private" } })).toEqual({
      truncated: true,
    });
    expect(messageMetadata({ part: { type: "finish", finishReason: "stop" } })).toBeUndefined();
  });

  it("compares same-name branches using only events in the requested local dates", async () => {
    const evolution = graphFixture();
    evolution.branches[1]!.title = evolution.branches[0]!.title;
    const dates: Record<string, string> = {
      ra: "2026-11-09T16:10:00.000Z",
      m2: "2026-11-11T15:59:00.000Z",
      w2: "2026-11-12T16:00:00.000Z",
    };
    for (const event of evolution.events) event.occurredAt = dates[event.id] ?? "2026-11-08T00:00:00.000Z";
    mocks.getTask.mockResolvedValue({ id: evolution.taskId, title: "知识库", evolution });
    const compare = (throughDate: string) =>
      sendMessage(
        false,
        "account",
        undefined,
        undefined,
        evolution.taskId,
        { scope: { type: "branch", branchId: "a" }, fromDate: "2026-11-09", throughDate },
        "b",
      );
    expect((await compare("2026-11-11")).status).toBe(200);
    const early = mocks.toUIMessageStream.mock.calls[0]![0].messageMetadata({ part: { type: "start" } });
    expect(early.branchComparison.branches[0]).toMatchObject({
      branchId: "a",
      label: "分支 1 · Markdown 方案",
      totalEvents: 2,
      results: { count: 1 },
      decisions: { count: 1 },
    });
    expect(early.branchComparison.branches[1]).toMatchObject({
      branchId: "b",
      label: "分支 2 · Markdown 方案",
      totalEvents: 0,
    });
    expect(early.taskReferences.map((r: { eventId?: string }) => r.eventId)).toEqual([undefined, "ra", "m2"]);
    expect(mocks.streamText.mock.calls[0]![0].instructions).not.toContain("关联方式还需验证");
    expect((await compare("2026-11-13")).status).toBe(200);
    const late = mocks.toUIMessageStream.mock.calls[1]![0].messageMetadata({ part: { type: "start" } });
    expect(late.branchComparison.branches[0].decisions).toMatchObject({
      count: 2,
      events: [{ title: "撤回采纳" }, { title: "纳入主线" }],
    });
    expect(late.taskReferences).toContainEqual(expect.objectContaining({ eventId: "w2" }));
    expect(mocks.streamText.mock.calls[1]![0].instructions).toContain("关联方式还需验证");
  });

  it("rejects duplicates, missing consent and branches outside the selected task", async () => {
    const filters = { scope: { type: "branch" as const, branchId: "a" } };
    expect((await sendMessage(false, "account", undefined, undefined, undefined, filters, "b")).status).toBe(400);
    expect((await sendMessage(false, "account", undefined, undefined, "task", filters, "a")).status).toBe(400);
    expect(mocks.getTask).not.toHaveBeenCalled();
    mocks.getTask.mockResolvedValue({ id: "task", title: "知识库", evolution: graphFixture() });
    expect((await sendMessage(false, "account", undefined, undefined, "task", filters, "elsewhere")).status).toBe(404);
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("reads the selected task using the account session and links a minimal context back to it", async () => {
    const description = "先核对纸灯三号。";
    mocks.getTask.mockResolvedValue({
      id: "source-task",
      title: "准备蓝色海报",
      description: description + "文".repeat(1200) + "不应共享的尾部",
      status: "in_progress",
      priority: "high",
      tags: ["internal-tag"],
      evolution: { privateTrail: "internal-task-history" },
    });

    expect((await sendMessage(false, "account", undefined, "source-task")).status).toBe(200);
    expect(mocks.getTask).toHaveBeenCalledWith("session", "source-task", expect.any(Request));
    expect(mocks.listPlanningTasks).not.toHaveBeenCalled();
    const { instructions } = mocks.streamText.mock.calls[0]![0];
    expect(instructions).toContain(description);
    expect(instructions).toContain("准备蓝色海报");
    expect(instructions).not.toMatch(/source-task|internal-tag|internal-task-history|不应共享的尾部/);
    const { messageMetadata } = mocks.toUIMessageStream.mock.calls[0]![0];
    expect(messageMetadata({ part: { type: "start" } })).toEqual({
      taskReferences: [{ id: "source-task", title: "准备蓝色海报" }],
    });
  });

  it("keeps unique references when sharing both the focused task and the backlog", async () => {
    const source = { id: "source-task", title: "当前任务", description: "当前任务描述" };
    const other = { id: "another-task", title: "其他待办", description: "其他任务描述" };
    mocks.getTask.mockResolvedValue(source);
    mocks.listPlanningTasks.mockResolvedValue({ tasks: [other, source], total: 2 });
    expect((await sendMessage(true, "account", undefined, source.id)).status).toBe(200);
    const { instructions } = mocks.streamText.mock.calls[0]![0];
    expect(instructions).toContain('"reference":"[[task:1]]","title":"当前任务"');
    expect(instructions).toContain('"reference":"[[task:2]]","title":"其他待办"');
    expect(instructions).not.toContain(other.description);
    const { messageMetadata } = mocks.toUIMessageStream.mock.calls[0]![0];
    expect(messageMetadata({ part: { type: "start" } })).toEqual({
      taskReferences: [
        { id: source.id, title: source.title },
        { id: other.id, title: other.title },
      ],
    });
  });

  it("loads explicit tasks in one scoped read and discloses only the requested planning fields in selection order", async () => {
    const first = { id: "a", title: "撰写周报", status: "todo", priority: "high", description: "私密内容" };
    const second = { ...first, id: "b", title: "安排评审", plannedDate: "2026-12-28" };
    mocks.listPlanningTasks.mockResolvedValue({
      tasks: [first, { ...first, id: "c", title: "其他待办" }, second],
      total: 18,
    });
    const response = await postMessage({ taskIds: ["b", "a"] });
    expect(response.status).toBe(200);
    expect(mocks.listPlanningTasks).toHaveBeenCalledOnce();
    expect(mocks.listPlanningTasks).toHaveBeenCalledWith(
      "session",
      {
        activeOnly: true,
        offset: 0,
        limit: 2,
        ids: ["b", "a"],
      },
      expect.any(Request),
    );
    const { instructions } = mocks.streamText.mock.calls[0][0];
    expect(instructions).toContain('"reference":"[[task:1]]","title":"安排评审"');
    expect(instructions).toContain('"reference":"[[task:2]]","title":"撰写周报"');
    expect(instructions).toContain('"plannedDate":"2026-12-28"');
    expect(instructions).not.toMatch(/其他待办|私密内容|18 项/);
  });

  it("rejects disabled, empty, invalid, duplicate and oversized selections before reading data", async () => {
    expect((await postMessage({ taskIds: ["a"], includeTasks: false })).status).toBe(400);
    for (const ids of [[], ["a", "a"], ["../a"], Array.from({ length: 31 }, (_, index) => String(index))]) {
      expect((await postMessage({ taskIds: ids })).status).toBe(400);
    }
    expect(mocks.readDeepSeekKey).not.toHaveBeenCalled();
    expect(mocks.listPlanningTasks).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("does not substitute other tasks or contact the model if the selection changed", async () => {
    const first = { id: "a", title: "任务一", status: "todo" };
    for (const tasks of [
      [first],
      [first, first],
      [first, { ...first, id: "b", status: "done" }],
      [first, { ...first, id: "c" }],
    ]) {
      mocks.listPlanningTasks.mockResolvedValueOnce({ tasks, total: 2 });
      const response = await postMessage({ taskIds: ["a", "b"] });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "selection_changed" });
    }
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("propagates stop to reads and skips model generation even if the task fetch returns late", async () => {
    const abort = new AbortController();
    mocks.listPlanningTasks.mockImplementationOnce(async (_session, _options, request: Request) => {
      expect(request.signal.aborted).toBe(false);
      abort.abort();
      expect(request.signal.aborted).toBe(true);
      return { tasks: [{ id: "a", title: "我的待办", status: "todo" }], total: 1 };
    });
    expect((await postMessage({ taskIds: ["a"] }, undefined, abort.signal)).status).toBe(408);
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("never calls the model for an invalid or inaccessible focused task", async () => {
    expect((await sendMessage(false, "account", undefined, "../another-task")).status).toBe(400);
    expect(mocks.getTask).not.toHaveBeenCalled();
    mocks.getTask.mockRejectedValue(new AppwriteRequestError(403, "forbidden"));
    expect((await sendMessage(false, "account", undefined, "another-task")).status).toBe(404);
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("shares recent evolution with source references independently of the basic task description", async () => {
    mocks.getTask.mockResolvedValue({
      id: "source-task",
      title: "知识库",
      description: "unshared basic description",
      evolution: graphFixture(),
    });

    expect((await sendMessage(false, "account", undefined, undefined, "source-task")).status).toBe(200);
    expect(mocks.getTask).toHaveBeenCalledExactlyOnceWith("session", "source-task", expect.any(Request));
    expect(mocks.listPlanningTasks).not.toHaveBeenCalled();
    const { instructions } = mocks.streamText.mock.calls[0]![0];
    expect(instructions).toContain("继续比较检索效果");
    expect(instructions).toContain("双向链接");
    expect(instructions).toContain("已撤回");
    expect(instructions).toContain("已搁置");
    expect(instructions).not.toMatch(/unshared basic description|graph-fixture|main-note|operationId|source-task/);
    const { messageMetadata } = mocks.toUIMessageStream.mock.calls[0]![0];
    expect(messageMetadata({ part: { type: "start" } }).taskReferences).toContainEqual({
      id: "source-task",
      title: "记录进展",
      eventId: "main-note",
    });
    const metadata = messageMetadata({ part: { type: "start" } });
    expect(metadata.evolutionSummary).toMatchObject({
      taskTitle: "知识库",
      query: { taskId: "source-task" },
      line: "主线和所有分支",
      hasHistory: true,
      totalEvents: graphFixture().events.length,
    });
    const event = metadata.evolutionSummary.events.find(
      ({ detail }: { detail: string }) => detail === "继续比较检索效果",
    );
    expect(event).toMatchObject({
      reference: `[[task:${metadata.taskReferences.findIndex(({ eventId }: { eventId?: string }) => eventId === "main-note") + 1}]]`,
      kind: "mainline",
    });
  });

  it("reports missing evolution and prevents sharing a second task through the evolution option", async () => {
    expect((await sendMessage(false, "account", undefined, "source-task", "different-task")).status).toBe(400);
    expect(mocks.getTask).not.toHaveBeenCalled();
    mocks.getTask.mockResolvedValue({ id: "source-task", title: "尚未开始" });
    expect((await sendMessage(false, "account", undefined, undefined, "source-task")).status).toBe(200);
    expect(mocks.streamText.mock.calls[0]![0].instructions).toContain("这条任务尚无演进记录。");
    const { messageMetadata } = mocks.toUIMessageStream.mock.calls[0]![0];
    expect(messageMetadata({ part: { type: "start" } }).evolutionSummary).toMatchObject({
      hasHistory: false,
      totalEvents: 0,
      events: [],
    });
  });

  it("validates scopes and dates before calling the model", async () => {
    expect(
      (await sendMessage(false, "account", undefined, undefined, undefined, { fromDate: "2026-11-10" })).status,
    ).toBe(400);
    expect(
      (
        await sendMessage(false, "account", undefined, undefined, "source-task", {
          fromDate: "2026-11-11",
          throughDate: "2026-11-10",
        })
      ).status,
    ).toBe(400);
    expect(mocks.getTask).not.toHaveBeenCalled();
    mocks.getTask.mockResolvedValue({ id: "source-task", title: "知识库", evolution: graphFixture() });
    expect(
      (
        await sendMessage(false, "account", undefined, undefined, "source-task", {
          scope: { type: "branch", branchId: "unrelated" },
        })
      ).status,
    ).toBe(404);
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("only provides citations inside the selected branch and reports an empty date range", async () => {
    mocks.getTask.mockResolvedValue({ id: "source-task", title: "知识库", evolution: graphFixture() });
    expect(
      (
        await sendMessage(false, "account", undefined, undefined, "source-task", {
          scope: { type: "branch", branchId: "b" },
        })
      ).status,
    ).toBe(200);
    const { messageMetadata } = mocks.toUIMessageStream.mock.calls[0]![0];
    expect(
      messageMetadata({ part: { type: "start" } }).taskReferences.map(({ eventId }: { eventId?: string }) => eventId),
    ).toEqual([undefined, "b", "rb", "pause-b"]);
    expect(messageMetadata({ part: { type: "start" } }).evolutionSummary).toMatchObject({
      line: "分支 2 · 自动分类方案",
      query: { taskId: "source-task", scope: { type: "branch", branchId: "b" } },
      totalEvents: 3,
    });
    expect(
      (
        await sendMessage(false, "account", undefined, undefined, "source-task", {
          fromDate: "2026-12-01",
        })
      ).status,
    ).toBe(200);
    expect(mocks.streamText.mock.calls[1]![0].instructions).toContain("所选范围内没有演进记录");
    expect(
      mocks.toUIMessageStream.mock.calls[1]![0].messageMetadata({ part: { type: "start" } }).evolutionSummary,
    ).toMatchObject({
      fromDate: "2026-12-01",
      hasHistory: true,
      totalEvents: 0,
      events: [],
    });
  });

  it("sends only the planning fields from a bounded page of active tasks", async () => {
    mocks.listPlanningTasks.mockResolvedValue({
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
    expect(mocks.listPlanningTasks).toHaveBeenCalledWith(
      "session",
      { activeOnly: true, offset: 0, limit: 30 },
      expect.any(Request),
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
    expect(mocks.listPlanningTasks).not.toHaveBeenCalled();

    expect((await sendMessage(false, "account", [{ type: `tool-${taskDraftToolName}`, output }])).status).toBe(200);
    const { messages } = mocks.streamText.mock.calls[1]![0];
    expect(messages[0].content).toContain("准备汇报");
    expect(messages[0].content).not.toContain("列出三个重点");
    expect(messages[0].content).not.toContain(output.drafts[0].id);
  });

  it("rejects a chat left open under a different account before reading or sending data", async () => {
    expect((await sendMessage(true, "previous-account")).status).toBe(403);
    expect(mocks.listPlanningTasks).not.toHaveBeenCalled();
    expect(mocks.streamText).not.toHaveBeenCalled();
  });
});
