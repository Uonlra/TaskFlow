import { describe, expect, it } from "vitest";

import { getTaskDraftExtractionJsonSchema, taskDraftExtractionSchema, taskDraftResponseSchema } from "./draft-contract";
import type { TaskDraftExtraction } from "./draft-contract";
import { getLocalDate, resolveTaskDraft } from "./draft-resolution";

const anchor = "2026-11-30";
const extraction: TaskDraftExtraction = {
  intent: "create_one",
  title: "交项目报告",
  deadlineText: null,
  priorityText: null,
  plannedText: null,
};

describe("task draft contract", () => {
  it("requires every extraction field and rejects unknown fields", () => {
    const taskDraftExtractionJsonSchema = getTaskDraftExtractionJsonSchema();
    expect(taskDraftExtractionSchema.parse(extraction)).toEqual(extraction);
    expect(taskDraftExtractionSchema.safeParse({ ...extraction, evidence: "extra" }).success).toBe(false);
    expect(taskDraftExtractionSchema.safeParse({ ...extraction, plannedText: undefined }).success).toBe(false);
    expect(taskDraftExtractionJsonSchema).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["intent", "title", "deadlineText", "priorityText", "plannedText"],
    });
    expect(taskDraftExtractionJsonSchema).not.toHaveProperty("$schema");
  });

  it("rejects nonexistent days in responses before displaying a draft", () => {
    expect(
      taskDraftResponseSchema.safeParse({
        kind: "draft",
        draft: { title: "报告", dueDate: "2026-02-29", priority: "medium" },
        notices: [],
      }).success,
    ).toBe(false);
  });
});

describe("getLocalDate", () => {
  it("uses the supplied timezone at a shared instant near midnight", () => {
    const now = new Date("2026-12-01T16:30:00Z");
    expect(getLocalDate("Asia/Shanghai", now)).toBe("2026-12-02");
    expect(getLocalDate("America/Los_Angeles", now)).toBe("2026-12-01");
    expect(() => getLocalDate("Mars/Olympus", now)).toThrow(RangeError);
  });
});

describe("resolveTaskDraft", () => {
  it("resolves an explicitly stated deadline and priority", () => {
    expect(
      resolveTaskDraft(
        "周五交项目报告，设为高优先级",
        { ...extraction, deadlineText: "周五", priorityText: "高优先级" },
        anchor,
      ),
    ).toEqual({
      kind: "draft",
      draft: { title: "交项目报告", dueDate: "2026-12-04", priority: "high" },
      notices: [],
    });
  });

  it.each([
    ["2026-12-04", "周五", "2026-12-04"],
    ["2026-12-06", "周五", "2026-12-11"],
    ["2026-12-06", "本周五", "2026-12-04"],
    ["2026-12-06", "下周一", "2026-12-07"],
    ["2026-12-07", "下周一", "2026-12-14"],
    ["2026-12-31", "明天", "2027-01-01"],
    ["2028-02-28", "2028年2月29日", "2028-02-29"],
  ])("converts %s with %s to %s", (localDate, expression, expected) => {
    const text = expression + "提交报告";
    expect(resolveTaskDraft(text, { ...extraction, deadlineText: expression }, localDate)).toMatchObject({
      draft: { dueDate: expected },
      notices: [],
    });
  });

  it.each([
    ["下周五交项目报告", "周五"],
    ["明天交项目报告", "周五"],
    ["周四或周五交项目报告", "周五"],
    ["2026-02-29交项目报告", "2026-02-29"],
    ["2026-11/30交项目报告", "2026-11/30"],
    ["下周内交项目报告", "下周内"],
  ])("asks the user to verify an uncertain deadline in %s", (text, deadlineText) => {
    expect(resolveTaskDraft(text, { ...extraction, deadlineText }, anchor)).toMatchObject({
      draft: { dueDate: null },
      notices: [expect.stringContaining("截止日期")],
    });
  });

  it("distinguishes a planned day from a stated deadline", () => {
    expect(resolveTaskDraft("周四开始整理项目报告", { ...extraction, plannedText: "周四" }, anchor)).toMatchObject({
      draft: { dueDate: null },
      notices: [expect.stringContaining("计划日期")],
    });
    expect(resolveTaskDraft("周四开始整理项目报告", { ...extraction, deadlineText: "周四" }, anchor)).toMatchObject({
      draft: { dueDate: null },
      notices: [expect.stringContaining("截止日期")],
    });
    expect(
      resolveTaskDraft(
        "周四开始整理项目报告，周五截止",
        { ...extraction, deadlineText: "周五", plannedText: "周四" },
        anchor,
      ),
    ).toMatchObject({ draft: { dueDate: "2026-12-04" }, notices: [expect.stringContaining("计划日期")] });
  });

  it("only sets a deadline when the raw text resolves overlap with the planned date", () => {
    const overlapping = { ...extraction, deadlineText: "周五", plannedText: "周五" };
    expect(resolveTaskDraft("周五做汇报", overlapping, anchor)).toMatchObject({
      draft: { dueDate: null },
      notices: [expect.stringContaining("截止日期"), expect.stringContaining("计划日期")],
    });
    expect(resolveTaskDraft("周五准备汇报并于周五截止", overlapping, anchor)).toMatchObject({
      draft: { dueDate: "2026-12-04" },
      notices: [expect.stringContaining("计划日期")],
    });
  });

  it.each([
    ["不要周五交项目报告", "周五"],
    ["周五前不要提交报告", "周五"],
    ["周五之后交项目报告", "周五"],
    ["周五到周末交项目报告", "周五"],
    ["从周五起交项目报告", "周五"],
    ["周五或周末交项目报告", "周五"],
    ["周五下午五点前交项目报告", "周五"],
    ["周五五点前交项目报告", "周五"],
    ["最晚周五17:00交项目报告", "周五"],
    ["报告在 2026-12-04T17:00 截止", "2026-12-04"],
  ])("does not turn a partial deadline from %s into a date", (text, deadlineText) => {
    expect(resolveTaskDraft(text, { ...extraction, deadlineText }, anchor)).toMatchObject({
      draft: { dueDate: null },
      notices: [expect.stringContaining("截止日期")],
    });
  });

  it.each(["周五之前交项目报告", "不晚于周五提交报告", "不是周四，周五截止"])(
    "supports an explicit deadline in %s",
    (text) => {
      expect(resolveTaskDraft(text, { ...extraction, deadlineText: "周五" }, anchor)).toMatchObject({
        draft: { dueDate: "2026-12-04" },
        notices: [],
      });
    },
  );

  it("keeps the existing default for an omitted, fabricated, or conflicting priority", () => {
    expect(resolveTaskDraft("交项目报告", extraction, anchor)).toMatchObject({
      draft: { priority: "medium", dueDate: null },
      notices: [],
    });
    expect(resolveTaskDraft("交项目报告", { ...extraction, priorityText: "高优先级" }, anchor)).toMatchObject({
      draft: { priority: "medium" },
      notices: [expect.stringContaining("优先级")],
    });
    expect(
      resolveTaskDraft("低优先级还是高优先级的项目报告", { ...extraction, priorityText: "高优先级" }, anchor),
    ).toMatchObject({ draft: { priority: "medium" }, notices: [expect.stringContaining("优先级")] });
  });

  it("uses explicit low priority and ignores a negated high priority", () => {
    expect(resolveTaskDraft("交项目报告，不太紧急", { ...extraction, priorityText: "不太紧急" }, anchor)).toMatchObject(
      { draft: { priority: "low" }, notices: [] },
    );
    expect(
      resolveTaskDraft("交项目报告，不需要高优先级", { ...extraction, priorityText: "高优先级" }, anchor),
    ).toMatchObject({ draft: { priority: "medium" }, notices: [expect.stringContaining("优先级")] });
  });

  it.each(["multiple_tasks", "unsupported_action", "missing_task"] as const)(
    "returns a clarification for %s",
    (intent) => {
      expect(resolveTaskDraft("任务指令", { ...extraction, intent }, anchor)).toEqual({
        kind: "clarify",
        reason: intent,
      });
    },
  );
});
