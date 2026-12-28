import { describe, expect, it } from "vitest";
import { conversationWindow, inputLimit, messagesForTransport } from "./conversation-window";

const message = (role: string, text: string) => ({ role, parts: [{ type: "text", text }] });

describe("assistant request history", () => {
  it("keeps the latest complete prompt and enforces both limits without altering the transcript", () => {
    const long = Array.from({ length: 160 }, (_, index) => message(index % 2 ? "assistant" : "user", String(index)));
    long.push(message("user", "下一步？"));
    const window = messagesForTransport(long);
    expect(window).toHaveLength(100);
    expect(window.at(-1)).toEqual(long.at(-1));
    expect(long).toHaveLength(161);
    const large = Array.from({ length: 10 }, () => message("user", "字".repeat(inputLimit)));
    expect(conversationWindow(large)).toHaveLength(6);
  });

  it("never sends stored metadata, internal ids, original tool inputs or outdated citations", () => {
    const result = messagesForTransport([
      {
        role: "assistant",
        parts: [
          { type: "text", text: "先讨论这项任务[[task:1]]。" },
          {
            type: "tool-propose_task_drafts",
            input: "private input",
            output: {
              drafts: [
                {
                  id: "a2437c69-d3d8-4944-8158-b4ec6fdee334",
                  title: "审阅计划",
                  description: "private body",
                  priority: "medium",
                  dueDate: "",
                },
              ],
            },
          },
        ],
        metadata: { taskReferences: [{ id: "private-task" }] },
      },
      message("user", "继续"),
    ] as Parameters<typeof messagesForTransport>[0]);
    const data = JSON.stringify(result);
    expect(data).toContain("审阅计划");
    expect(data).not.toMatch(/private|task:1|a2437c69/);
  });

  it("rejects a malformed latest turn instead of retrying an older user instruction", () => {
    for (const last of [
      message("assistant", "回答"),
      message("user", " "),
      message("user", "a".repeat(inputLimit + 1)),
    ]) {
      expect(conversationWindow([message("user", "不要重复发送"), last])).toEqual([]);
    }
  });
});
