// @vitest-environment jsdom

import { fireEvent, render, screen, within } from "@testing-library/react";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AssistantChat } from "./assistant-chat";
import { assistantComposerStorage } from "./composer-storage";
import { openLocalAssistantSession } from "./local-session";
import { taskDraftToolName } from "./task-draft";

vi.mock("@/features/auth/providers/auth-provider", () => ({
  useAuth: () => ({ user: { id: "draft-test" }, isLoading: false }),
}));

beforeEach(() => {
  for (const name of ["localStorage", "sessionStorage"]) {
    const values = new Map<string, string>();
    vi.stubGlobal(name, {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
  }
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("uses the latest reply to generate editable drafts without replacing the input or creating a task", async () => {
  const accountId = "draft-test";
  openLocalAssistantSession(accountId).saveMessages([
    { id: "question", role: "user", parts: [{ type: "text", text: "这周怎么安排？" }] },
    { id: "plan", role: "assistant", parts: [{ type: "text", text: "建议先审阅报告，再安排演示。" }] },
  ]);
  assistantComposerStorage(accountId).write("draft", "还没发出的输入");
  const fields = { title: "审阅报告", description: "核对关键结论", priority: "high", dueDate: "" };
  const draft = { ...fields, id: "366d9ebc-e01f-497d-81ef-c8b31b654988" };
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (input === "/api/tasks") {
      return Response.json({ task: { id: "saved-task", title: JSON.parse(String(init?.body)).title } });
    }
    if (input !== "/api/assistant-chat") throw new Error("Unexpected request");
    return createUIMessageStreamResponse({
      stream: createUIMessageStream({
        execute({ writer }) {
          writer.write({ type: "start", messageId: "draft-response" });
          writer.write({
            type: "tool-input-available",
            toolCallId: "draft-call",
            toolName: taskDraftToolName,
            input: { drafts: [fields] },
          });
          writer.write({ type: "tool-output-available", toolCallId: "draft-call", output: { drafts: [draft] } });
          writer.write({ type: "finish" });
        },
      }),
    });
  });

  render(<AssistantChat accountId={accountId} cloudEnabled={false} canSend />);
  fireEvent.click(await screen.findByRole("button", { name: "生成任务草稿" }));
  const card = await screen.findByRole("form", { name: "任务草稿：审阅报告" });
  expect(screen.getByRole("textbox", { name: "消息" })).toHaveValue("还没发出的输入");
  expect(screen.queryByRole("button", { name: "生成任务草稿" })).not.toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/assistant-chat");
  expect(JSON.parse(String(init?.body)).messages.slice(-2)).toMatchObject([
    { role: "assistant", parts: [{ text: "建议先审阅报告，再安排演示。" }] },
    { role: "user", parts: [{ text: expect.stringContaining("上一条回复") }] },
  ]);

  fireEvent.change(within(card).getByRole("textbox", { name: "标题" }), { target: { value: "审阅最终报告" } });
  fireEvent.change(within(card).getByLabelText("计划日期"), { target: { value: "2026-12-30" } });
  fireEvent.change(within(card).getByLabelText("截止日期"), { target: { value: "2026-12-29" } });
  expect(within(card).getByRole("status")).toHaveTextContent("计划日期晚于截止日期");
  fireEvent.change(within(card).getByLabelText("计划日期"), { target: { value: "2026-12-28" } });
  expect(within(card).queryByRole("status")).toBeNull();
  fireEvent.click(within(card).getByRole("button", { name: "任务草稿" }));
  fireEvent.click(within(card).getByRole("button", { name: "审阅最终报告" }));
  fireEvent.click(within(card).getByRole("button", { name: "保存任务" }));
  await screen.findByText("已保存：审阅最终报告");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({
    plannedDate: "2026-12-28",
    dueDate: "2026-12-29",
  });
});
