import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { extractTask, getModelConfig } from "./model-service";

vi.mock("server-only", () => ({}));

const fetchModel = vi.fn<typeof fetch>();
const input = "明天交预算，设为高优先级";
const localDate = "2026-12-02";
const timeZone = "Asia/Shanghai";
const extraction = {
  intent: "create_one",
  title: "交预算",
  deadlineText: "明天",
  priorityText: "高优先级",
  plannedText: null,
};

function modelReply(content: string, finishReason = "stop", refusal: string | null = null) {
  return Response.json({ choices: [{ finish_reason: finishReason, message: { content, refusal } }] });
}

function extract(signal = new AbortController().signal) {
  const config = getModelConfig();
  if (!config) throw new Error("Missing test model configuration.");
  return extractTask(config, input, localDate, timeZone, signal);
}

function rejectOnAbort(_input: RequestInfo | URL, request?: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    request?.signal?.addEventListener("abort", () => reject(request.signal?.reason), { once: true });
  });
}

describe("task draft providers", () => {
  beforeEach(() => {
    vi.stubEnv("AI_PROVIDER", "openai");
    vi.stubEnv("AI_MODEL", "");
    vi.stubEnv("OPENAI_BASE_URL", "");
    vi.stubEnv("DEEPSEEK_BASE_URL", "");
    vi.stubEnv("OPENAI_API_KEY", "fixture-openai-key");
    vi.stubEnv("DEEPSEEK_API_KEY", "fixture-deepseek-key");
    fetchModel.mockReset();
    vi.stubGlobal("fetch", fetchModel);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("extracts a draft in one OpenAI request with a strict JSON schema", async () => {
    fetchModel.mockResolvedValueOnce(modelReply(JSON.stringify(extraction)));

    await expect(extract()).resolves.toEqual(extraction);
    expect(fetchModel).toHaveBeenCalledTimes(1);
    expect(fetchModel).toHaveBeenCalledWith(
      new URL("https://api.openai.com/v1/chat/completions"),
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: { Authorization: "Bearer fixture-openai-key", "Content-Type": "application/json" },
      }),
    );
    const requestBody = JSON.parse(String(fetchModel.mock.calls[0]?.[1]?.body));
    expect(requestBody).toMatchObject({
      model: "gpt-4.1-mini",
      stream: false,
      max_completion_tokens: 512,
      messages: [
        { role: "system", content: expect.any(String) },
        { role: "user", content: JSON.stringify({ text: input, localDate, timeZone }) },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "task_draft",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["intent", "title", "deadlineText", "priorityText", "plannedText"],
          },
        },
      },
    });
  });

  it("uses the DeepSeek credential, JSON mode and a bounded completion after switching providers", async () => {
    vi.stubEnv("AI_PROVIDER", "deepseek");
    fetchModel.mockResolvedValueOnce(modelReply(JSON.stringify(extraction)));

    await expect(extract()).resolves.toEqual(extraction);
    expect(fetchModel).toHaveBeenCalledTimes(1);
    expect(fetchModel).toHaveBeenCalledWith(
      new URL("https://api.deepseek.com/chat/completions"),
      expect.objectContaining({
        method: "POST",
        headers: { Authorization: "Bearer fixture-deepseek-key", "Content-Type": "application/json" },
      }),
    );
    const requestBody = JSON.parse(String(fetchModel.mock.calls[0]?.[1]?.body));
    expect(requestBody).toMatchObject({
      model: "deepseek-flash",
      stream: false,
      max_tokens: 512,
      thinking: { type: "disabled" },
      messages: [
        {
          role: "system",
          content: expect.stringContaining('JSON 输出为 {"intent":"create_one"'),
        },
        { role: "user", content: JSON.stringify({ text: input, localDate, timeZone }) },
      ],
      response_format: { type: "json_object" },
    });
    expect(requestBody).not.toHaveProperty("max_completion_tokens");
  });

  it.each([
    ["OpenAI", "openai", "OPENAI_API_KEY"],
    ["DeepSeek", "deepseek", "DEEPSEEK_API_KEY"],
  ])("requires the selected %s credential when the other provider is configured", (_label, provider, key) => {
    vi.stubEnv("AI_PROVIDER", provider);
    vi.stubEnv(key, "");

    expect(getModelConfig()).toBeNull();
    expect(fetchModel).not.toHaveBeenCalled();
  });

  it.each([
    ["blank content", "  ", "stop", null],
    ["invalid JSON", "{", "stop", null],
    ["incomplete schema", '{"intent":"create_one"}', "stop", null],
    ["refusal", JSON.stringify(extraction), "stop", "fixture refusal"],
    ["truncation", JSON.stringify(extraction), "length", null],
  ])("rejects %s without retrying", async (_label, content, finishReason, refusal) => {
    fetchModel.mockResolvedValueOnce(modelReply(content, finishReason, refusal));

    await expect(extract()).rejects.toMatchObject({ status: 502, code: "invalid_model_output" });
    expect(fetchModel).toHaveBeenCalledTimes(1);
  });

  it.each([
    [429, 429, "rate_limited"],
    [401, 503, "model_unavailable"],
    [503, 503, "model_unavailable"],
  ])("maps provider status %i to application status %i without a retry", async (upstream, status, code) => {
    fetchModel.mockResolvedValueOnce(Response.json({ error: "fixture provider error" }, { status: upstream }));

    await expect(extract()).rejects.toMatchObject({ status, code });
    expect(fetchModel).toHaveBeenCalledTimes(1);
  });

  it("maps a disconnected provider to an unavailable service", async () => {
    fetchModel.mockRejectedValueOnce(new TypeError("fetch failed"));

    await expect(extract()).rejects.toMatchObject({ status: 503, code: "model_unavailable" });
    expect(fetchModel).toHaveBeenCalledTimes(1);
  });

  it("aborts a timed-out provider request", async () => {
    const timeout = new AbortController();
    const timeoutSignal = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    fetchModel.mockImplementationOnce(rejectOnAbort);

    const result = expect(extract()).rejects.toMatchObject({ status: 504, code: "model_timeout" });
    timeout.abort();

    await result;
    expect(timeoutSignal).toHaveBeenCalledWith(10_000);
    expect(fetchModel).toHaveBeenCalledTimes(1);
    expect(fetchModel.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it("aborts the provider request when the client disconnects", async () => {
    const client = new AbortController();
    fetchModel.mockImplementationOnce(rejectOnAbort);

    const result = expect(extract(client.signal)).rejects.toMatchObject({ status: 499, code: "cancelled" });
    client.abort();

    await result;
    expect(fetchModel).toHaveBeenCalledTimes(1);
    expect(fetchModel.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });
});
