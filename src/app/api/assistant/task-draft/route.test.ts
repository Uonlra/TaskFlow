import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as availability } from "../availability/route";
import { POST } from "./route";
import { assistantAccountHeader } from "@/features/assistant/draft-contract";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/shared/lib/appwrite/server", () => ({ getCurrentAuthEnvelope: mocks.auth }));

let accountNumber = 0;
const instruction = { text: "明天前交费用清单，优先级高", timeZone: "Asia/Shanghai" };
const fetchMock = vi.fn<typeof fetch>();
function post(payload: unknown = instruction, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/assistant/task-draft", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(payload),
    }),
  );
}
function checkAvailability(headers: Record<string, string> = {}) {
  return availability(new Request("http://localhost/api/assistant/availability", { headers }));
}
function upstreamSuccess() {
  return Response.json({
    choices: [
      {
        finish_reason: "stop",
        message: {
          content: JSON.stringify({
            intent: "create_one",
            title: "交费用清单",
            deadlineText: "明天",
            plannedText: null,
            priorityText: "优先级高",
          }),
        },
      },
    ],
  });
}
beforeEach(() => {
  const id = "test-drafts-" + ++accountNumber;
  mocks.auth.mockResolvedValue({ user: { id } });
  vi.stubEnv("AI_ASSISTANT_ENABLED", "1");
  vi.stubEnv("AI_ASSISTANT_ALLOWED_USER_IDS", "another-user, " + id);
  vi.stubEnv("AI_PROVIDER", "deepseek");
  vi.stubEnv("DEEPSEEK_API_KEY", "local-test-value");
  vi.stubEnv("DEEPSEEK_BASE_URL", "https://model.example.test");
  fetchMock.mockReset().mockImplementation(async () => upstreamSuccess());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("助手试用权限与草稿请求", () => {
  it("账号能生成草稿，午夜按用户时区计算且只请求一次模型", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T16:30:00Z"));
    expect(await (await checkAvailability()).json()).toEqual({ enabled: true });
    expect(fetchMock).not.toHaveBeenCalled();
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      kind: "draft",
      draft: { title: "交费用清单", dueDate: "2026-12-03", priority: "high" },
      notices: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://model.example.test/chat/completions");
  });

  it.each(["guest", "not-listed", "disabled", "unconfigured"])("拒绝不可用状态 %s", async (state) => {
    if (state === "guest") mocks.auth.mockResolvedValue(null);
    if (state === "not-listed") vi.stubEnv("AI_ASSISTANT_ALLOWED_USER_IDS", "different-user");
    if (state === "disabled") vi.stubEnv("AI_ASSISTANT_ENABLED", "0");
    if (state === "unconfigured") vi.stubEnv("DEEPSEEK_API_KEY", "");
    const response = await checkAvailability();
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({ enabled: false });
    expect((await post()).status).toBe(state === "guest" ? 401 : state === "unconfigured" ? 503 : 403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("只向同一登录账号的桌面工作区开放模型", async () => {
    const headers = { [assistantAccountHeader]: "pilot-desktop" };
    expect(await (await checkAvailability(headers)).json()).toEqual({ enabled: false });
    expect((await post(instruction, headers)).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubEnv("AI_ASSISTANT_ALLOWED_USER_IDS", "pilot-desktop");
    mocks.auth.mockResolvedValue({ user: { id: "pilot-desktop" } });
    expect(await (await checkAvailability(headers)).json()).toEqual({ enabled: true, accountId: "pilot-desktop" });
    expect((await post(instruction, headers)).status).toBe(200);
  });

  it.each([
    { ...instruction, text: " " },
    { ...instruction, text: "a".repeat(1001) },
    { ...instruction, timeZone: "Space/Moon" },
    { ...instruction, accountId: "another-user" },
  ])("无效输入不会发给模型", async (payload) => {
    expect((await post(payload)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("账号一分钟内只允许五次有效调用，时间窗结束后恢复", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = new Date("2026-12-02T03:00:00Z").getTime();
    vi.setSystemTime(start);
    for (let i = 0; i < 5; i++) expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    vi.setSystemTime(start + 60_000);
    expect((await post()).status).toBe(200);
  });
});
