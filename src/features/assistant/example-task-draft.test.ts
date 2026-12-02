import { describe, expect, it } from "vitest";
import { EXAMPLE_TASK_INSTRUCTION, getExampleTaskDraft } from "./example-task-draft";

describe("示例草稿的本地截止日期", () => {
  it.each([
    [new Date(2026, 11, 2), "2026-12-04"],
    [new Date(2026, 11, 4), "2026-12-04"],
    [new Date(2026, 11, 26), "2027-01-01"],
  ] as const)("在 %s 生成最近的周五 %s", (today, dueDate) => {
    expect(getExampleTaskDraft(EXAMPLE_TASK_INSTRUCTION, today)).toMatchObject({
      dueDate,
      priority: "high",
      status: "todo",
    });
  });
});
