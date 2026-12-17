import { expect, it } from "vitest";

import { graphCommand, graphFixture } from "../../../test/fixtures/task-evolution";
import { restoreEvolutionFilters } from "./evolution-summary-card-data";
import { buildEvolutionSummaryCard, summarizeTaskEvolution } from "./task-evolution-summary";

it("bounds the context while preserving older mainline and decision records", () => {
  let state = graphFixture();
  for (let index = 0; index < 20; index++) {
    state = graphCommand(state, `recent-branch-update-${index}`, {
      type: "record_progress",
      branchId: "a",
      note: "最新分支备注",
    });
  }

  const summary = summarizeTaskEvolution(state, (id) => id);
  expect(summary.totalEvents).toBe(state.events.length);
  expect(summary.events.length).toBeLessThanOrEqual(19);
  expect(summary.events.find(({ reference }) => reference === "main-note")?.detail).toBe("继续比较检索效果");
  expect(summary.events.find(({ reference }) => reference === "w2")?.points).toEqual(["双向链接"]);
  expect(summary.events.at(-1)?.reference).toBe("recent-branch-update-19");
});

it("distinguishes same-name branches and keeps the status recorded by a step event", () => {
  let state = graphFixture();
  state = graphCommand(state, "same-name", {
    type: "create_branch",
    title: "Markdown 方案",
    question: "在另一个工作区是否有效？",
  });
  state = graphCommand(state, "step", { type: "add_step", branchId: "same-name", title: "验证索引" });
  state = graphCommand(state, "done", { type: "set_step_done", branchId: "same-name", stepId: "step", done: true });
  state = graphCommand(state, "reopen", { type: "set_step_done", branchId: "same-name", stepId: "step", done: false });

  const summary = summarizeTaskEvolution(state, (id) => id);
  const branches = summary.branches.filter(({ title }) => title === "Markdown 方案");
  expect(branches.map(({ branchNumber }) => branchNumber)).toEqual([4, 1]);
  expect(summary.events.find(({ reference }) => reference === "done")).toMatchObject({
    branchNumber: 4,
    stepUpdate: { title: "验证索引", done: true },
  });
});

it("recovers older events inside an inclusive local date range without borrowing current state", () => {
  let state = graphFixture();
  for (let index = 0; index < 20; index++) {
    state = graphCommand(state, `later-${index}`, { type: "record_progress", branchId: "a", note: "后续分支更新" });
  }
  state = {
    ...state,
    events: state.events.map((event) => ({
      ...event,
      occurredAt:
        event.id === "main-note"
          ? "2026-11-10T16:10:00.000Z"
          : event.id.startsWith("later-")
            ? "2026-11-20T08:00:00.000Z"
            : "2026-11-11T16:00:00.000Z",
    })),
  };

  const summary = summarizeTaskEvolution(
    state,
    (id) => id,
    { fromDate: "2026-11-11", throughDate: "2026-11-11" },
    "Asia/Shanghai",
  );
  expect(summary.totalEvents).toBe(1);
  expect(summary.events.map(({ reference }) => reference)).toEqual(["main-note"]);
  expect(summary.goal).toBeUndefined();
  expect(summary.selectedRange?.timeZone).toBe("Asia/Shanghai");
});

it("matches task-graph mainline events and isolates a selected branch by ID", () => {
  const state = graphFixture();
  const mainline = summarizeTaskEvolution(state, (id) => id, { scope: { type: "mainline" } });
  expect(mainline.events.map(({ reference }) => reference)).toContain("w2");
  expect(mainline.events.map(({ reference }) => reference)).not.toContain("note-a");

  const branch = summarizeTaskEvolution(state, (id) => id, { scope: { type: "branch", branchId: "b" } });
  expect(branch.events.map(({ reference }) => reference)).toEqual(["b", "rb", "pause-b"]);
  expect(branch.totalEvents).toBe(3);
  expect(branch.branches.map(({ title }) => title)).toEqual(["自动分类方案"]);
});

it("restores the saved branch ID and date bounds even when the branch label changes", () => {
  const task = { id: "task", title: "知识库", branches: [{ id: "a", title: "新方案" }] };
  const scope = { type: "branch", branchId: "a" } as const;
  const filters = { scope, fromDate: "2026-11-11", throughDate: "2026-11-12" };
  const summary = summarizeTaskEvolution(graphFixture(), (id) => id, filters, "Asia/Shanghai");
  const card = buildEvolutionSummaryCard(task.id, task.title, summary, filters, "Asia/Shanghai");

  expect(restoreEvolutionFilters(card, task)).toEqual({ filters, needsScope: false });
  expect(restoreEvolutionFilters(card, { ...task, branches: [] })).toEqual({
    filters: { fromDate: filters.fromDate, throughDate: filters.throughDate },
    needsScope: true,
  });
});

it("restores an older card by its numbered branch label even when two branches share a title", () => {
  const task = {
    id: "task",
    title: "知识库",
    branches: [
      { id: "a", title: "Markdown 方案" },
      { id: "b", title: "Markdown 方案" },
    ],
  };
  const legacyCard = {
    taskTitle: task.title,
    line: "分支 2 · Markdown 方案",
    timeZone: "Asia/Shanghai",
    hasHistory: true,
    totalEvents: 0,
    events: [],
  };

  expect(restoreEvolutionFilters(legacyCard, task)).toMatchObject({
    filters: { scope: { type: "branch", branchId: "b" } },
    needsScope: false,
  });
  expect(restoreEvolutionFilters({ ...legacyCard, line: "分支 2 · 其他方案" }, task)).toEqual({
    filters: { fromDate: undefined, throughDate: undefined },
    needsScope: true,
  });
});
