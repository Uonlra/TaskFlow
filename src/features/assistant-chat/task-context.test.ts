import { describe, expect, it } from "vitest";
import { recentPeriod } from "./evolution-period";
import { taskContextBody } from "./task-context-dialog";

describe("assistant task context", () => {
  it("uses the selected calendar's day across midnight, a year boundary and DST", () => {
    const now = new Date("2026-12-31T17:15:00Z");
    expect(recentPeriod(7, "Asia/Shanghai", now)).toEqual({ fromDate: "2026-12-26", throughDate: "2027-01-01" });
    expect(recentPeriod(7, "America/Los_Angeles", now)).toEqual({ fromDate: "2026-12-25", throughDate: "2026-12-31" });
    expect(recentPeriod(30, "America/New_York", new Date("2026-03-20T04:15:00Z"))).toEqual({
      fromDate: "2026-02-19",
      throughDate: "2026-03-20",
    });
  });

  it("leaves data unshared when the user has only opened a task or cleared the checkbox selection", () => {
    const body = taskContextBody({ task: { id: "a", title: "分析", branches: [] }, backlog: [] });
    expect(body.includeTasks).toBe(false);
    expect(body.taskIds).toBeUndefined();
    expect(body.focusedTaskId).toBeUndefined();
    expect(body.focusedEvolutionTaskId).toBeUndefined();
  });

  it("never passes additional planning IDs or a task description to a branch comparison", () => {
    const body = taskContextBody({
      task: {
        id: "a",
        title: "项目",
        branches: [
          { id: "left", title: "一" },
          { id: "right", title: "二" },
        ],
      },
      basic: true,
      backlog: [{ id: "b", title: "未授权待办", status: "todo" }],
      evolution: {
        filters: { scope: { type: "branch", branchId: "left" } },
        compareBranchId: "right",
        timeZone: "Asia/Shanghai",
      },
    });
    expect(JSON.parse(JSON.stringify(body))).toEqual({
      includeTasks: false,
      focusedEvolutionTaskId: "a",
      evolutionFilters: { scope: { type: "branch", branchId: "left" } },
      compareBranchId: "right",
      timeZone: "Asia/Shanghai",
    });
  });
});
