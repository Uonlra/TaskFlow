import { expect, test, type Locator } from "@playwright/test";
import { graphFixture, graphFixtureTime } from "../fixtures/task-evolution";
import { longHistoryFixture } from "../fixtures/task-evolution-long-history";

test.use({ viewport: { width: 1440, height: 1000 } });

test("采纳详情展示确切的来源结论，定位后保持节点可见", async ({ page }, testInfo) => {
  const evolution = graphFixture();
  const task = {
    id: evolution.taskId,
    title: evolution.goal.objective,
    description: "",
    status: evolution.status,
    priority: "medium",
    tags: [],
    createdAt: graphFixtureTime,
    evolution,
  };
  await page.addInitScript((sample) => {
    sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample]));
    localStorage.setItem("u-task-settings", JSON.stringify({ darkMode: true }));
  }, task);
  await page.goto(`/tasks/${task.id}?event=m1`);
  const graph = page.getByRole("region", { name: "演进记录" });
  const inspector = graph.getByRole("region", { name: "节点详情" });
  const provenance = inspector.getByRole("group", { name: "来源结论" });
  await expect(provenance).toContainText("Markdown 方案");
  await expect(provenance).toContainText("目录与链接验证有效");
  await expect(provenance).not.toContainText("继续验证目录层级");
  await expect(graph.locator('[data-edge-kind="merge"][data-target-event="m1"]')).toHaveAttribute(
    "data-source-event",
    "ra",
  );
  await page.screenshot({ path: testInfo.outputPath("merge-provenance-dark.png") });
  await provenance.getByRole("button", { name: "定位来源结论" }).click();
  const source = graph.getByRole("button", { name: /提交结论 Markdown 方案.*目录与链接验证有效/ });
  await expect(source).toBeFocused();
  await expect(source).toHaveAttribute("aria-expanded", "true");
  await expect(inspector.getByRole("heading", { name: "提交结论" })).toBeVisible();
  expect(
    await source.evaluate((row) => {
      const header = row.closest(".task-evolution-graph-table")!.querySelector(".task-evolution-graph-columns")!;
      return row.getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 1;
    }),
  ).toBe(true);
});

async function graphBounds(scroll: Locator) {
  return scroll.evaluate((element) => {
    const copy = element.querySelector<HTMLElement>(".task-evolution-graph-record")!;
    const headings = element.querySelector<HTMLElement>(".task-evolution-graph-columns")!;
    const eventHeading = element.querySelector<HTMLElement>(".task-evolution-graph-event-heading")!;
    return {
      width: element.clientWidth,
      copyWidth: copy.getBoundingClientRect().width,
      copyLeft: copy.getBoundingClientRect().left - element.getBoundingClientRect().left,
      eventHeadingLeft: eventHeading.getBoundingClientRect().left - element.getBoundingClientRect().left,
      headingTop: headings.getBoundingClientRect().top - element.getBoundingClientRect().top,
      pan: element.scrollLeft,
    };
  });
}

test("少量分支在详情与工作台中完整展示且不产生横向滚动", async ({ page }, testInfo) => {
  const task = longHistoryFixture(30, 3);
  await page.addInitScript((sample) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample])), task);
  await page.goto(`/tasks/${task.id}`);
  const scroll = page.getByRole("group", { name: "任务演进图与记录" });
  await expect(scroll).toBeVisible();
  expect(await scroll.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.goto("/tasks?status=all");
  await page.getByRole("tab", { name: "活动", exact: true }).click();
  const preview = page.locator(".task-detail-panel__activity .task-evolution-graph.is-compact");
  await expect(preview).toBeVisible();
  const previewScroll = preview.getByRole("group", { name: "任务演进图与记录" });
  expect(await previewScroll.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const bounds = await graphBounds(previewScroll);
  expect(bounds.copyLeft + bounds.copyWidth).toBeLessThanOrEqual(bounds.width + 1);
  await page.screenshot({ path: testInfo.outputPath("workbench-preview.png") });
});

test("多分支横向浏览保持正文位置，分支聚焦定位最新活动", async ({ page }, testInfo) => {
  const task = longHistoryFixture(90, 30);
  await page.addInitScript((sample) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample])), task);
  await page.goto(`/tasks/${task.id}`);
  const graph = page.getByRole("region", { name: "演进记录", exact: true });
  const scroll = graph.getByRole("group", { name: "任务演进图与记录" });
  await expect(graph.getByRole("heading", { name: "演进记录" })).toBeVisible();
  const before = await graphBounds(scroll);
  expect(before.copyWidth).toBeGreaterThan(before.width * 0.65);
  await graph.getByRole("button", { name: "向右看分支" }).click();
  await expect.poll(async () => (await graphBounds(scroll)).pan).toBeGreaterThan(0);
  const panned = await graphBounds(scroll);
  expect(Math.abs(panned.copyLeft - before.copyLeft)).toBeLessThan(1);
  expect(panned.copyWidth).toBe(before.copyWidth);
  expect(Math.abs(panned.eventHeadingLeft - panned.copyLeft)).toBeLessThan(1);
  await scroll.evaluate((element) => {
    element.scrollTop = 140;
  });
  expect(Math.abs((await graphBounds(scroll)).headingTop - before.headingTop)).toBeLessThan(1);
  await graph.getByRole("button", { name: "回到主线" }).click();
  await expect.poll(async () => (await graphBounds(scroll)).pan).toBe(0);

  const branch = task.evolution!.branches.at(-1)!;
  const latest = task.evolution!.events.filter((event) => event.branchId === branch.id).at(-1)!;
  const selector = graph.getByRole("combobox", { name: "突出分支" });
  await selector.focus();
  await selector.selectOption(branch.id);
  const latestNode = graph.locator(`[data-event-node="${latest.id}"]`);
  await expect
    .poll(() =>
      latestNode.evaluate((node) => {
        const point = node.querySelector(".task-evolution-graph-point")!.getBoundingClientRect();
        const group = node.closest(".task-evolution-graph-scroll")!;
        const area = group.getBoundingClientRect();
        const copy = group.querySelector(".task-evolution-graph-record")!.getBoundingClientRect();
        return (
          point.left >= area.left && point.right <= copy.left && point.top >= area.top && point.bottom <= area.bottom
        );
      }),
    )
    .toBe(true);
  await expect(selector).toBeFocused();
  await expect(graph.getByRole("region", { name: "节点详情" })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("desktop-focused.png") });

  await selector.selectOption("");
  await expect.poll(async () => (await graphBounds(scroll)).pan).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(graph.locator(".task-evolution-graph-svg")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const row = graph.locator(".task-evolution-graph-row:not(.is-gap)").first();
  const rowBox = await row.boundingBox();
  const timeBox = await row.locator("time").boundingBox();
  expect(timeBox!.y + timeBox!.height).toBeLessThanOrEqual(rowBox!.y + rowBox!.height);
  const nodeBox = await graph.locator("[data-event-node]").first().boundingBox();
  expect(nodeBox!.y + nodeBox!.height / 2).toBeCloseTo(rowBox!.y + rowBox!.height / 2, 0);
  await page.screenshot({ path: testInfo.outputPath("mobile.png") });
});
