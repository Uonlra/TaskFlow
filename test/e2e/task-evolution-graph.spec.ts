import { expect, test, type Locator } from "@playwright/test";
import { longHistoryFixture } from "../fixtures/task-evolution-long-history";
import { graphFixture, graphFixtureTime } from "../fixtures/task-evolution";

test.use({ viewport: { width: 1440, height: 1000 } });

test("长历史的画布概览保留关键记录，点选放大且查找后恢复视图", async ({ page }) => {
  const task = longHistoryFixture(310, 6);
  await page.addInitScript((sample) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample])), task);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tasks/${task.id}`);
  await page.getByRole("button", { name: "展开演进图" }).click();
  const canvas = page.getByRole("dialog", { name: "全屏演进画布" });
  const overview = canvas.getByRole("group", { name: "演进概览" });
  const inspector = canvas.getByRole("complementary", { name: "画布节点详情" });
  const zoom = canvas.getByLabel("缩放比例");
  const cards = canvas.locator(".task-tree-canvas-records button");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await canvas.getByRole("button", { name: "回到最新" }).click();
    await expect(cards.first()).toBeInViewport();
    expect(await cards.count()).toBeLessThan(90);
    await canvas.getByRole("button", { name: "适应画布" }).click();
    await expect(overview).toBeVisible();
    const initialZoom = await zoom.innerText();
    expect(parseFloat(initialZoom)).toBeLessThan(5);
    await expect(overview.getByRole("button", { name: /第 310 条记录/ })).toBeInViewport();
    await expect(overview.getByRole("button", { name: /建立演进起点/ })).toBeInViewport();
    const rects = await overview.getByRole("button").evaluateAll((buttons) =>
      buttons.map((button) => {
        const b = button.getBoundingClientRect();
        return [b.top, b.bottom];
      }),
    );
    expect(rects.length).toBeGreaterThan(4);
    expect(rects.slice(1).every(([y], i) => y > rects[i][1])).toBe(true);
    await canvas.getByRole("button", { name: "查找演进记录" }).click();
    const input = canvas.getByRole("searchbox");
    await input.fill("第 20 次");
    const selected = canvas.locator('.task-tree-canvas-records [aria-pressed="true"]');
    await expect(selected.locator("mark")).toHaveText("第 20 次");
    await expect(selected).toBeInViewport({ ratio: 0.95 });
    await expect(canvas.locator('[data-event-node="event-20"]')).toBeInViewport();
    await input.press("Escape");
    await expect(overview).toBeVisible();
    await expect(zoom).toHaveText(initialZoom);
    await overview
      .getByRole("button", { name: /纳入主线/ })
      .first()
      .click();
    await expect(inspector).toContainText("采纳理由");
    await expect(selected).toBeInViewport({ ratio: 0.92 });
    await page.keyboard.press("Shift+1");
    await expect(overview).toBeVisible();
    await page.keyboard.press("Shift+2");
    await expect(selected).toBeInViewport({ ratio: 0.92 });
    await canvas.getByRole("button", { name: "关闭画布节点详情" }).click();
    await expect(inspector).toHaveCount(0);
    await canvas.getByRole("button", { name: "适应画布" }).click();
    const latest = overview.getByRole("button", { name: /第 310 条记录/ });
    await latest.hover();
    await expect(overview.locator("[data-preview] button")).toContainText("最新");
    // #309 is too close to the latest label, but its dot remains actionable.
    const dot = overview.locator('[data-overview-node="event-308"]');
    await dot.hover();
    await expect(overview.locator(".task-tree-overview-target")).toContainText("第 308 次验证");
    await dot.click();
    await expect(inspector).toContainText("第 309 条记录");
    await expect(inspector.getByText(/第 308 次验证/)).toHaveCount(1);
    await canvas.getByRole("button", { name: "关闭画布节点详情" }).click();
  }
});

test("主线固定，轨道分组切换与探索面板的分支选择双向联动", async ({ page }) => {
  const task = longHistoryFixture(90, 9);
  await page.setViewportSize({ width: 1540, height: 968 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((sample) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample])), task);
  await page.goto(`/tasks/${task.id}`);
  const graph = page.getByRole("region", { name: "演进记录", exact: true });
  const scroll = graph.getByRole("group", { name: "任务演进图与记录" });
  await expect(graph.getByRole("button", { name: "聚焦主线" })).toBeVisible();
  await expect.poll(() => scroll.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  const chooser = page.getByRole("navigation", { name: "探索分支" }).getByRole("button");
  await graph.getByRole("button", { name: /聚焦方案 1：/ }).click();
  await expect(chooser.first()).toHaveAttribute("aria-pressed", "true");
  await chooser.last().click();
  await graph.getByRole("heading", { name: "演进记录" }).hover();
  await expect(graph.getByRole("combobox", { name: "突出分支" })).toHaveValue(task.evolution!.branches.at(-1)!.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(graph.getByLabel("当前分支轨道")).toHaveText("8–9 / 9");
  await expect
    .poll(() =>
      scroll.evaluate((el) => {
        const last = el.querySelector(".task-tree-lanes button:last-child")!.getBoundingClientRect();
        const copy = el.querySelector(".task-evolution-graph-record")!.getBoundingClientRect();
        return Math.abs(last.right - copy.left);
      }),
    )
    .toBeLessThan(1);
  await graph.getByRole("combobox", { name: "突出分支" }).selectOption(task.evolution!.branches.at(-2)!.id);
  const previous = graph.getByRole("button", { name: "上一组轨道" });
  await expect(previous).toBeEnabled();
  const origin = await graphBounds(scroll);
  await previous.click();
  await expect.poll(async () => (await graphBounds(scroll)).pan).toBeLessThan(origin.pan);
  await expect
    .poll(() =>
      scroll.evaluate((el) => {
        const main = el.querySelector('[data-edge-kind="main"]')!.getBoundingClientRect();
        const label = el.querySelector(".task-tree-lanes button")!.getBoundingClientRect();
        // SVG path bounds can include the stroke. Compare the two centers.
        return Math.abs(main.x + main.width / 2 - label.x - label.width / 2);
      }),
    )
    .toBeLessThan(1);
  await expect(graph.getByRole("button", { name: "聚焦主线" })).toBeInViewport({ ratio: 1 });
  expect((await graphBounds(scroll)).copyLeft).toEqual(origin.copyLeft);
  await page.setViewportSize({ width: 1540, height: 968 });
  await graph.getByRole("button", { name: "展开演进图" }).click();
  const canvas = page.getByRole("dialog", { name: "全屏演进画布" });
  await canvas.getByRole("combobox", { name: "画布分支" }).selectOption(task.evolution!.branches[0].id);
  await expect(canvas.locator('[data-event-node="event-81"]')).toBeInViewport();
  await expect(canvas.locator(".task-tree-canvas-records button").filter({ hasText: "第 81 次验证" })).toBeInViewport({
    ratio: 0.99,
  });
});

test("查找覆盖折叠和未加载的历史，关闭后恢复原位置，打开后能检查命中节点", async ({ page }) => {
  const task = longHistoryFixture(310, 6);
  await page.addInitScript((sample) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample])), task);
  await page.goto(`/tasks/${task.id}`);
  const graph = page.getByRole("region", { name: "演进记录", exact: true });
  const scroll = graph.getByRole("group", { name: "任务演进图与记录" });
  const search = graph.getByRole("button", { name: "查找演进记录" });
  const input = graph.getByRole("searchbox", { name: "查找演进记录" });
  const target = graph.locator('[data-event-node="event-20"]');
  await search.click();
  await input.fill("第 20 次");
  await expect(target).toBeInViewport();
  await expect(graph.locator("[data-found] mark")).toHaveText("第 20 次");
  expect(await graph.locator("[data-event-node]").count()).toBeLessThanOrEqual(30);
  await graph.getByRole("button", { name: "查看节点详情" }).click();
  await expect(graph.getByRole("region", { name: "节点详情" })).toContainText("第 20 次验证");
  await graph.getByRole("button", { name: "关闭节点详情" }).click();
  await graph.getByRole("button", { name: "查看全部 310 条记录" }).click();
  await graph.getByRole("button", { name: /加载更早记录/ }).click();
  const coordinates = (el: Element) => [el.scrollLeft, el.scrollTop];
  const before = await scroll.evaluate((el) => {
    el.scrollTop = 2250;
    el.scrollLeft = 68;
    return [el.scrollLeft, el.scrollTop];
  });
  expect(before[1]).toBeGreaterThan(1700);
  await search.click();
  await input.fill("第 90 次");
  await expect(graph.locator('[data-event-node="event-90"]')).toBeInViewport();
  await input.press("Escape");
  await expect(search).toBeFocused();
  await expect.poll(() => scroll.evaluate(coordinates)).toEqual(before);
  await page.setViewportSize({ width: 320, height: 740 });
  await search.click();
  await input.fill("第 20 次");
  await expect(graph.locator("[data-found] mark")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("两条演进记录在宽屏保持独立图区，窄屏仍可阅读", async ({ page }) => {
  const task = longHistoryFixture(2, 1);
  await page.addInitScript((sample) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample])), task);
  await page.goto(`/tasks/${task.id}`);
  const scroll = page.getByRole("group", { name: "任务演进图与记录" });
  await expect
    .poll(async () => {
      const bounds = await graphBounds(scroll);
      return bounds.copyLeft / bounds.width;
    })
    .toBeGreaterThan(0.42);
  const svg = scroll.locator(".task-evolution-graph-svg");
  await expect.poll(() => svg.evaluate((element) => element.clientHeight)).toBeGreaterThanOrEqual(300);
  await expect(svg.locator(".task-tree-node-label")).toHaveCount(2);
  await expect(svg.locator(".task-tree-open-tip")).toHaveCount(1);
  await page.getByLabel("任务信息与操作").click();
  await expect(page.getByRole("complementary", { name: "任务属性与操作" })).toBeVisible();
  await page.getByLabel("任务信息与操作").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => svg.evaluate((element) => element.clientHeight)).toBeGreaterThanOrEqual(190);
  await expect(svg.locator(".task-tree-node-label")).toHaveCount(0);
  await expect(svg.locator(".task-tree-open-tip")).toHaveCount(1);
  await expect(page.getByRole("region", { name: "目标与探索" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("回放逐条展示演进，支持拖动、定位、退出并保留查看位置", async ({ page }) => {
  const task = longHistoryFixture(90, 3);
  await page.addInitScript((sample) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample])), task);
  await page.goto(`/tasks/${task.id}`);
  const graph = page.getByRole("region", { name: "演进记录", exact: true });
  const scroll = graph.getByRole("group", { name: "任务演进图与记录" });
  const player = graph.getByRole("group", { name: "演进回放" });
  const seek = player.getByRole("slider");
  await expect(seek).toHaveValue("89");
  const rows = graph.locator(".task-evolution-graph-row");
  const initial = await rows.count();
  await scroll.evaluate((el) => {
    el.scrollTop = 117;
  });
  const top = await scroll.evaluate((el) => el.scrollTop);
  await player.getByRole("button", { name: "回放演进" }).click();
  await expect(seek).toHaveValue("0");
  await expect(graph.locator(".task-tree-node[data-current]")).toHaveAttribute("data-marker", "start");
  await expect(seek).toHaveValue("1");
  await player.getByRole("button", { name: "暂停回放" }).click();
  await player.getByRole("button", { name: "下一帧" }).click();
  await expect(seek).toHaveValue("2");
  await expect(graph.locator(".task-tree-node[data-current]")).toHaveAttribute("data-event-node", "event-2");
  await seek.fill("47");
  const current = graph.locator(".task-tree-node[data-current]");
  await expect(current).toHaveAttribute("data-event-node", "event-47");
  await expect(current).toBeInViewport();
  expect(await rows.count()).toBeLessThanOrEqual(30);
  await seek.press("End");
  await expect(seek).toHaveValue("89");
  await expect(player.getByRole("button", { name: "重新播放" })).toBeVisible();
  await seek.press("Escape");
  await expect(player.getByRole("button", { name: "回放演进" })).toBeFocused();
  await expect(rows).toHaveCount(initial);
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(top);
  expect(
    await page.evaluate(() => JSON.parse(sessionStorage.getItem("u-task-guest-tasks")!)[0].evolution.events.length),
  ).toBe(90);
});

test("窄屏全屏初次进入同时看见主线和分支，切换导航图不遮挡原图", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const task = longHistoryFixture(4, 3);
  task.title = "阅读论文《Memory-Guided Restoration for Infrared–Visible Video Fusion under Infrared Unavailability》";
  await page.addInitScript((sample) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample])), task);
  await page.goto(`/tasks/${task.id}`);
  await page.getByRole("button", { name: "展开演进图" }).click();
  const canvas = page.getByRole("dialog", { name: "全屏演进画布" });
  await expect(canvas).toBeVisible();
  await expect(canvas.locator(".task-tree-minimap")).toBeHidden();
  expect(await canvas.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollLeft === 0)).toBe(true);
  for (const lane of await canvas.locator(".task-tree-canvas-lane-labels span").all()) {
    await expect(lane).toBeInViewport({ ratio: 1 });
  }
  await expect(canvas.locator('[data-marker="start"]')).toBeInViewport();
  const map = canvas.getByRole("button", { name: "导航图" });
  await map.click();
  await expect(canvas.locator(".task-tree-minimap")).toBeVisible();
  await map.click();
  await expect(canvas.locator(".task-tree-minimap")).toBeHidden();
});

test("手机选择节点时显示详情且不被底部导航遮挡，关闭后焦点回到原记录", async ({ page }) => {
  const task = longHistoryFixture(12, 3);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((sample) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample])), task);
  await page.goto(`/tasks/${task.id}`);
  const graph = page.getByRole("region", { name: "演进记录", exact: true });
  const latest = graph.locator(".task-evolution-graph-row[data-latest] button");
  await graph.locator("[data-latest] .task-tree-node-hit").click();
  const close = graph.getByRole("button", { name: "关闭节点详情" });
  await expect(close).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      close.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }),
    )
    .toBe(true);
  await close.click();
  await expect(latest).toBeFocused();
  await expect(graph.locator(".task-tree-ripple").first()).toHaveCSS("animation-name", "none");
});

test("全屏画布支持拖动、缩放、导航和精确结论回溯", async ({ page }) => {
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
  await page.addInitScript((sample) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample])), task);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/tasks/${task.id}`);
  const opener = page.getByRole("button", { name: "展开演进图" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "全屏演进画布" });
  await expect(dialog).toBeVisible();
  const world = dialog.locator(".task-tree-canvas-world");
  const transform = () => world.evaluate((element) => getComputedStyle(element).transform);
  await dialog.getByRole("button", { name: "适应画布" }).click();
  const fitted = await transform();
  const viewport = dialog.getByRole("region", { name: "演进画布视口" });
  const bounds = (await viewport.boundingBox())!;
  await page.mouse.move(bounds.x + 15, bounds.y + 110);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 140, bounds.y + 170, { steps: 8 });
  await page.mouse.up();
  await expect.poll(transform).not.toBe(fitted);
  const zoom = dialog.getByLabel("缩放比例");
  const oldZoom = await zoom.textContent();
  await page.mouse.wheel(0, -150);
  await expect(zoom).not.toHaveText(oldZoom!);
  await viewport.press("0");
  await expect.poll(transform).toBe(fitted);
  await dialog.locator(".task-tree-minimap svg").click({ position: { x: 55, y: 70 } });
  await expect.poll(transform).not.toBe(fitted);
  await dialog.getByRole("combobox", { name: "画布分支" }).selectOption("b");
  await expect(dialog.getByRole("combobox", { name: "画布分支" })).toHaveValue("b");
  const date = dialog.getByRole("combobox", { name: "按日期定位" });
  await date.selectOption({ index: 1 });
  await expect(dialog.getByRole("complementary", { name: "画布节点详情" })).toContainText("撤回采纳");
  await dialog.getByRole("button", { name: "定位来源结论" }).click();
  await expect(dialog.locator("[data-traced]")).toHaveAttribute("data-source-event", "ra");
  await expect(dialog.locator("[data-traced]")).toHaveAttribute("data-target-event", "m2");
  await dialog.getByRole("button", { name: "返回采纳记录" }).click();
  await expect(dialog.getByRole("complementary", { name: "画布节点详情" })).toContainText("补充关联方法");
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole("button", { name: "回到最新" }).click();
  await expect(dialog.getByRole("complementary", { name: "画布节点详情" })).toContainText("撤回采纳");
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const touch = await page.context().newCDPSession(page);
  const mobile = (await viewport.boundingBox())!;
  const mid = Math.round(mobile.x + mobile.width / 2);
  const y = Math.round(mobile.y + mobile.height / 2);
  const mobileZoom = await zoom.textContent();
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: mid - 25, y, id: 1 },
      { x: mid + 25, y, id: 2 },
    ],
  });
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: mid - 48, y, id: 1 },
      { x: mid + 48, y, id: 2 },
    ],
  });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await touch.detach();
  await expect(zoom).not.toHaveText(mobileZoom!);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("采纳回溯同时展示来源与目标，减少动态效果时保留路径高亮", async ({ page }) => {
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
  await page.addInitScript((sample) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([sample])), task);
  await page.goto(`/tasks/${task.id}`);
  const graph = page.getByRole("region", { name: "演进记录", exact: true });
  const branch = graph.locator('[data-edge-kind="branch"][data-target-event="ra2"] + .task-tree-edge-hit');
  // A vertical SVG path has a zero-width bounding box. Hit its painted center.
  await graph.scrollIntoViewIfNeeded();
  const center = await branch.evaluate((element) => {
    const path = element as SVGPathElement;
    const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(center.x, center.y);
  await expect(graph.getByRole("combobox", { name: "突出分支" })).toHaveValue("a");
  await graph.getByRole("button", { name: "聚焦Markdown 方案" }).click();
  await graph.locator('[data-event-node="m1"] .task-tree-node-hit').click();
  const provenance = graph.getByRole("group", { name: "来源结论" });
  await expect(provenance).toContainText("Markdown 方案");
  await expect(provenance).toContainText("目录与链接验证有效");
  await expect(provenance).not.toContainText("继续验证目录层级");
  await expect(graph.locator("[data-traced]")).toHaveAttribute("data-target-event", "m1");
  await expect
    .poll(() =>
      graph.evaluate((element) => {
        const top = element.querySelector(".task-tree-labels")!.getBoundingClientRect().bottom;
        const bottom = element.querySelector(".task-evolution-graph-scroll")!.getBoundingClientRect().bottom;
        return ["ra", "m1"].every((id) => {
          const bounds = element.querySelector(`[data-event-node="${id}"]`)!.getBoundingClientRect();
          return bounds.top >= top && bounds.bottom <= bottom;
        });
      }),
    )
    .toBe(true);
  await expect(graph.locator(".task-tree-trace")).toHaveCSS("animation-name", "task-tree-flow");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await provenance.getByRole("button", { name: "定位来源结论" }).click();
  const source = graph.getByRole("button", { name: /提交结论 Markdown 方案.*目录与链接验证有效/ });
  await expect(source).toBeFocused();
  await expect(source).toHaveAttribute("aria-expanded", "true");
  await expect(graph.locator(".task-tree-trace")).toHaveCSS("animation-name", "none");
  await expect(graph.locator("[data-traced]")).toHaveAttribute("data-source-event", "ra");
  await graph.getByRole("button", { name: "返回采纳记录" }).click();
  await expect(graph.getByRole("button", { name: /纳入主线.*先确定组织方式/ })).toBeFocused();
});

async function graphBounds(scroll: Locator) {
  return scroll.evaluate((element) => {
    const copy = element.querySelector<HTMLElement>(".task-evolution-graph-record")!;
    return {
      width: element.clientWidth,
      copyWidth: copy.getBoundingClientRect().width,
      copyLeft: copy.getBoundingClientRect().left - element.getBoundingClientRect().left,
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
  await preview.getByRole("button", { name: "展开演进图" }).click();
  await expect(page.getByRole("dialog", { name: "全屏演进画布" })).toBeVisible();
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
  await expect.poll(async () => (await graphBounds(scroll)).pan).toBeGreaterThan(0);
  const initialPan = (await graphBounds(scroll)).pan;
  const choices = page.getByRole("navigation", { name: "探索分支" });
  const last = choices.getByRole("button").last();
  await expect(last).toBeInViewport();
  await choices.getByRole("button").first().hover();
  await expect.poll(async () => (await graphBounds(scroll)).pan).toBeLessThan(initialPan);
  await graph.getByRole("heading", { name: "演进记录" }).hover();
  await expect.poll(async () => (await graphBounds(scroll)).pan).toBe(initialPan);
  await scroll.evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });
  const panned = await graphBounds(scroll);
  expect(panned.pan).toBeGreaterThan(0);
  expect(Math.abs(panned.copyLeft - before.copyLeft)).toBeLessThan(1);
  expect(panned.copyWidth).toBe(before.copyWidth);

  const branch = task.evolution!.branches.at(-1)!;
  const latest = task.evolution!.events.filter((event) => event.branchId === branch.id).at(-1)!;
  const selector = graph.getByRole("combobox", { name: "突出分支" });
  await selector.focus();
  await selector.selectOption(branch.id);
  const latestNode = graph.locator(`[data-event-node="${latest.id}"]`);
  await expect
    .poll(() =>
      latestNode.evaluate((node) => {
        const circle = node.querySelector("circle")!.getBoundingClientRect();
        const group = node.closest(".task-evolution-graph-scroll")!;
        const area = group.getBoundingClientRect();
        const copy = group.querySelector(".task-evolution-graph-record")!.getBoundingClientRect();
        return (
          circle.left >= area.left &&
          circle.right <= copy.left &&
          circle.top >= area.top &&
          circle.bottom <= area.bottom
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
  // Read a single layout after the container's ResizeObserver has had a
  // chance to replace desktop rows with the two-line phone layout.
  await expect
    .poll(() =>
      scroll.evaluate((el) => {
        const row = el.querySelector(".task-evolution-graph-row:not(.is-gap)")!;
        const bounds = row.getBoundingClientRect();
        const time = row.querySelector("time")!.getBoundingClientRect();
        const node = el.querySelector("[data-event-node]")!.getBoundingClientRect();
        return {
          timestampFits: time.top >= bounds.top && time.bottom <= bounds.bottom,
          nodeAligned: Math.abs(node.y + node.height / 2 - bounds.y - bounds.height / 2) < 0.5,
        };
      }),
    )
    .toEqual({ timestampFits: true, nodeAligned: true });
  await page.screenshot({ path: testInfo.outputPath("mobile.png") });
});
