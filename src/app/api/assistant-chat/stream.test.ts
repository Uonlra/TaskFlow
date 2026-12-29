import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/appwrite/server", () => ({ getCurrentAuthEnvelope: async () => ({ user: { id: "account" } }) }));
vi.mock("@/shared/lib/appwrite/session", () => ({ getAppwriteSessionSecret: vi.fn() }));
vi.mock("@/shared/lib/appwrite/tasks", () => ({ getTask: vi.fn(), listPlanningTasks: vi.fn() }));
vi.mock("@/features/assistant-chat/deepseek-key-repository", () => ({ readDeepSeekKey: async () => "fixture-secret" }));

const provider = vi.fn<typeof fetch>();
function send(text = "上午先做什么？", signal?: AbortSignal) {
  return POST(
    new Request("http://localhost/api/assistant-chat", {
      method: "POST",
      signal,
      body: JSON.stringify({
        accountId: "account",
        includeTasks: false,
        timeZone: "Asia/Shanghai",
        messages: [{ role: "user", parts: [{ type: "text", text }] }],
      }),
    }),
  );
}

function completion(delta: object, finish: string | null) {
  return (
    "data: " +
    JSON.stringify({
      id: "completion-1",
      object: "chat.completion.chunk",
      created: 1760000000,
      model: "deepseek-flash",
      choices: [{ index: 0, delta, finish_reason: finish }],
    }) +
    "\n\n"
  );
}

describe("assistant route through the installed AI SDK", () => {
  beforeEach(() => {
    provider.mockReset();
    vi.stubGlobal("fetch", provider);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("streams text with private caching, preserves the prompt and drops provider reasoning", async () => {
    provider.mockResolvedValue(
      new Response(
        completion({ role: "assistant", reasoning_content: "private reasoning" }, null) +
          completion({ content: "先确认截止时间。" }, null) +
          completion({}, "stop") +
          "data: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } },
      ),
    );
    const response = await send();
    expect(response.headers.get("cache-control")).toContain("no-store");
    const stream = await response.text();
    expect(stream).toContain("先确认截止时间。");
    expect(stream).toContain("[DONE]");
    expect(stream).not.toMatch(/private reasoning|fixture-secret/);
    expect(provider).toHaveBeenCalledOnce();
    const [url, init] = provider.mock.calls[0];
    expect(String(url)).toBe("https://api.deepseek.com/chat/completions");
    expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      thinking: { type: "disabled" },
      stream: true,
      model: "deepseek-flash",
      messages: expect.arrayContaining([expect.objectContaining({ role: "user", content: "上午先做什么？" })]),
    });
  });

  it("delivers a length stop as resumable metadata, not a provider error", async () => {
    provider.mockResolvedValue(
      new Response(
        completion({ role: "assistant", content: "今天先" }, null) + completion({}, "length") + "data: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } },
      ),
    );
    const stream = await (await send()).text();
    expect(stream).toContain('"truncated":true');
    expect(stream).toContain('"finishReason":"length"');
    expect(stream).not.toContain('"type":"error"');
    expect(provider).toHaveBeenCalledOnce();
  });

  it("assembles streamed tool arguments into dated and undated draft cards without a task write", async () => {
    const draft = {
      title: "准备材料",
      description: "整理评审资料",
      priority: "high",
      plannedDate: "2026-12-28",
      dueDate: "2026-12-30",
    };
    const legacy = { title: "预留时间", description: "", priority: "low", dueDate: "" };
    const args = JSON.stringify({ drafts: [draft, legacy] });
    provider.mockResolvedValue(
      new Response(
        completion(
          {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "drafts-1",
                type: "function",
                function: { name: "propose_task_drafts", arguments: args.slice(0, 18) },
              },
            ],
          },
          null,
        ) +
          completion({ tool_calls: [{ index: 0, function: { arguments: args.slice(18) } }] }, null) +
          completion({}, "tool_calls") +
          "data: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } },
      ),
    );
    const stream = await (await send("生成两条任务草稿")).text();
    const events = stream
      .split("\n")
      .filter((line) => line.startsWith("data: {"))
      .map((line) => JSON.parse(line.slice(6)));
    const output = events.find((event) => event.type === "tool-output-available")?.output;
    expect(output?.drafts).toMatchObject([draft, legacy]);
    expect(output.drafts[0].id).not.toBe(output.drafts[1].id);
    expect(
      JSON.parse(String(provider.mock.calls[0][1]?.body)).tools[0].function.parameters.properties.drafts.items
        .properties,
    ).toHaveProperty("plannedDate");
    expect(stream).not.toContain("fixture-secret");
    expect(provider).toHaveBeenCalledOnce();
  });

  it("does not expose provider errors or silently retry a billable request", async () => {
    provider.mockResolvedValue(
      Response.json({ error: { message: "private provider details", type: "rate_limit" } }, { status: 429 }),
    );
    const stream = await (await send()).text();
    expect(stream).toContain("rate_limited");
    expect(stream).not.toMatch(/fixture-secret|private provider details/);
    expect(provider).toHaveBeenCalledOnce();
  });

  it("turns an upstream timeout into a recoverable connection error", async () => {
    const timer = new AbortController();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => (ms === 90_000 ? timer.signal : timeout(ms)));
    provider.mockImplementation(async (_url, init) => {
      timer.abort(new DOMException("private timer details", "TimeoutError"));
      init?.signal?.throwIfAborted();
      throw new Error("timeout not forwarded");
    });
    const stream = await (await send()).text();
    expect(stream).toContain("connection_interrupted");
    expect(stream).not.toContain("private timer details");
    expect(provider).toHaveBeenCalledOnce();
  });

  it("propagates a disconnect to the upstream request", async () => {
    const abort = new AbortController();
    provider.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          const signal = init!.signal!;
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    const response = await send("生成日程", abort.signal);
    const stream = response.text();
    await vi.waitFor(() => expect(provider).toHaveBeenCalledOnce());
    abort.abort();
    expect(provider.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(await stream).not.toContain("fixture-secret");
  });

  it("refuses oversized and invalid bodies before any provider call", async () => {
    expect((await send("一".repeat(120_000))).status).toBe(413);
    expect((await send("a".repeat(8001))).status).toBe(400);
    expect((await send("   ")).status).toBe(400);
    expect(provider).not.toHaveBeenCalled();
  });
});
