import { expect, test } from "@playwright/test";
import type { Task } from "../../src/features/tasks/types/task.types";
import type { TaskflowDesktopBridge } from "../../src/shared/lib/desktop/bridge";
import { graphFixture, graphFixtureTime } from "../fixtures/task-evolution";

const task: Task = {
  id: "task-list-example",
  title: "示例任务",
  description: "",
  tags: [],
  status: "todo",
  priority: "medium",
  createdAt: "2026-08-17T08:00:00.000Z",
};
const email = "task-list@example.com";
const auth = {
  user: { id: "task-list-user", email, name: "任务列表验收", emailVerified: true },
  profile: { id: "task-list-user", email, fullName: "任务列表验收" },
  session: { expire: "2099-01-01T00:00:00.000Z" },
};

const pagedGuestTasks: Task[] = Array.from({ length: 92 }, (_, index) => ({
  ...task,
  id: `return-task-${index}`,
  title: `保留任务 ${index}`,
  tags: ["验收"],
  createdAt: new Date(Date.UTC(2026, 7, 17, 8, index)).toISOString(),
}));
const filteredPageHref = "/tasks?query=%E4%BF%9D%E7%95%99&status=all&page=2";

test("同一窗口宽度下侧栏折叠会重新安排工作台，窄窗详情可按 Escape 收起", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: {} }));
  await page.addInitScript(
    (items) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify(items)),
    pagedGuestTasks,
  );
  await page.goto("/tasks");
  const workbench = page.getByRole("region", { name: "桌面端任务工作台" });
  const panel = page.getByRole("complementary", { name: "任务详情", exact: true });
  await expect(workbench).toHaveAttribute("data-layout", "compact");
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "收起侧边栏" }).click();
  await expect(workbench).toHaveAttribute("data-layout", "docked");
  await expect(panel).toBeVisible();

  await page.setViewportSize({ width: 1024, height: 720 });
  await expect(workbench).toHaveAttribute("data-layout", "compact");
  await expect(panel).toHaveCount(0);
  const row = workbench.getByRole("row", { name: /保留任务 2(?:\s|$)/ });
  await expect(row.getByText("验收", { exact: true })).toBeVisible();
  await row.focus();
  await row.press("Enter");
  await expect(panel.getByRole("heading", { name: "保留任务 2" })).toBeVisible();
  await expect(workbench.locator(".desktop-task-workbench__main")).toHaveAttribute("inert", "");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(row).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1024);
});

for (const width of [1440, 390]) {
  test(`${width}px 从详情返回恢复筛选、页码、选中任务和滚动位置`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: {} }));
    await page.addInitScript(
      (items) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify(items)),
      pagedGuestTasks,
    );
    await page.goto(filteredPageHref);
    const compactMobile = width === 390;
    const taskRow = compactMobile
      ? page.getByRole("link", { name: /保留任务 68(?:\s|$)/ })
      : page.getByRole("row", { name: /保留任务 68(?:\s|$)/ });
    await expect(taskRow).toBeVisible();
    await taskRow.scrollIntoViewIfNeeded();
    if (!compactMobile) await taskRow.click();
    const open = compactMobile ? taskRow : page.getByRole("link", { name: "打开完整详情" });
    const readScroll = () =>
      compactMobile
        ? page.evaluate(() => window.scrollY)
        : page.getByRole("rowgroup", { name: "可滚动任务列表" }).evaluate((element) => element.scrollTop);
    const scroll = await readScroll();
    expect(scroll).toBeGreaterThan(300);
    await open.click();
    await expect(page.getByRole("heading", { name: "保留任务 68", exact: true })).toBeVisible();
    if (compactMobile) await page.goBack();
    else await page.getByRole("link", { name: "返回任务列表" }).click();
    await expect(page).toHaveURL(filteredPageHref);
    await expect(page.getByRole("navigation", { name: "任务分页" })).toContainText("第 2 / 2 页");
    await expect(
      compactMobile
        ? page.getByRole("searchbox", { name: "搜索任务" })
        : page.getByRole("textbox", { name: "搜索任务、标签" }),
    ).toHaveValue("保留");
    await expect(taskRow).toHaveAttribute(compactMobile ? "aria-current" : "aria-selected", "true");
    await expect.poll(async () => Math.abs((await readScroll()) - scroll)).toBeLessThan(4);
  });
}

test("移动端的工具栏合并搜索和备份菜单，快捷分类下直接显示任务", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: {} }));
  await page.addInitScript((item) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify([item])), task);
  await page.goto("/tasks");
  const row = page.getByRole("link", { name: /示例任务/ });
  await expect(row).toBeVisible();
  const search = page.getByRole("searchbox", { name: "搜索任务" });
  const backup = page.getByRole("region", { name: "移动端任务列表" }).getByLabel("任务备份");
  expect(Math.abs((await backup.boundingBox())!.y - (await search.boundingBox())!.y)).toBeLessThan(12);
  expect((await row.boundingBox())!.y).toBeLessThan(350);
  await expect(page.getByRole("button", { name: "还原备份" })).toBeHidden();
  await backup.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "还原备份" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "还原备份" })).toBeHidden();
  await expect(backup).toBeFocused();
});

test("云端列表保留可用任务并仅在选中演进任务时读取完整详情", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 844 });
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: auth }));
  const evolution = graphFixture();
  const summary = {
    ...task,
    id: evolution.taskId,
    title: evolution.goal.objective,
    status: evolution.status,
    createdAt: graphFixtureTime,
    hasEvolution: true,
  };
  await page.route(/\/api\/tasks\?/, (route) => {
    const isSearch = new URL(route.request().url()).searchParams.has("query");
    return route.fulfill({
      json: {
        tasks: isSearch ? [] : [task, summary],
        total: isSearch ? 0 : 3,
        page: 1,
        pageSize: 50,
        hasNext: false,
        hasUnavailableTasks: true,
        categoryCounts: { all: 3, active: 3, done: 0, near: 0, activeHigh: 0 },
      },
    });
  });
  let detailRequests = 0;
  await page.route(`**/api/tasks/${summary.id}`, (route) =>
    ++detailRequests === 1
      ? route.fulfill({ status: 422, json: { message: "任务演进记录无法识别。" } })
      : route.fulfill({ json: { task: { ...summary, evolution } } }),
  );

  await page.goto("/tasks");
  const list = page.getByRole("region", { name: "桌面端任务工作台" });
  const panel = list.getByRole("complementary", { name: "任务详情", exact: true });
  await expect(panel.getByRole("heading", { name: task.title, exact: true })).toBeVisible();
  await expect(page.getByText("部分任务无法显示", { exact: true })).toBeVisible();
  expect(detailRequests).toBe(0);

  await list.getByRole("button", { name: `查看「${summary.title}」的探索关系` }).click();
  await expect(panel.getByRole("alert")).toContainText("任务演进记录无法识别");
  await expect(list.getByRole("row", { name: /示例任务/ })).toBeVisible();
  await expect(panel.getByRole("button", { name: "编辑", exact: true })).toBeHidden();
  await panel.getByRole("button", { name: "重试详情" }).click();
  await expect(panel.getByRole("button", { name: "编辑", exact: true })).toBeVisible();
  await panel.getByRole("tab", { name: "活动" }).click();
  await expect(panel.getByRole("group", { name: "任务演进图与记录" })).toBeVisible();
  expect(detailRequests).toBe(2);

  await list.getByRole("textbox", { name: "搜索任务、标签" }).fill("不存在");
  await expect(list.getByRole("heading", { name: "没有匹配结果" })).toBeVisible();
  await expect(list.getByRole("button", { name: "清除筛选" })).toBeVisible();
  await expect(page.getByText("部分任务无法显示", { exact: true })).toBeVisible();
});

for (const width of [1440, 390]) {
  test(`${width}px 搜索等待期间保留焦点，零结果可以清除筛选`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route("**/api/auth/me", (route) => route.fulfill({ json: auth }));
    const searchRequests: string[] = [];
    const routeNavigations: string[] = [];
    let finishSearch!: () => void;
    const slowResponse = new Promise<void>((resolve) => (finishSearch = resolve));

    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/tasks" && url.searchParams.has("query") && request.headers().rsc) {
        routeNavigations.push(url.search);
      }
    });
    await page.route(/\/api\/tasks\?/, async (route) => {
      const query = new URL(route.request().url()).searchParams.get("query");
      if (query) {
        searchRequests.push(query);
        await slowResponse;
      }
      await route.fulfill({
        json: {
          tasks: query ? [] : [task],
          total: query ? 0 : 1,
          page: 1,
          pageSize: 50,
          hasNext: false,
          categoryCounts: { all: 1, active: 1, done: 0, near: 0, activeHigh: 0 },
        },
      });
    });

    try {
      await page.clock.install();
      await page.goto("/tasks");
      const taskRow =
        width === 390 ? page.getByRole("link", { name: /示例任务/ }) : page.getByRole("row", { name: /示例任务/ });
      await expect(taskRow).toBeVisible();
      const search =
        width === 390
          ? page.getByRole("searchbox", { name: "搜索任务" })
          : page.getByRole("textbox", { name: "搜索任务、标签" });
      await search.focus();
      await search.dispatchEvent("compositionstart");
      await search.fill("bucunzai");
      await page.clock.runFor(400);
      expect(searchRequests).toEqual([]);
      await search.fill("不存在");
      await search.dispatchEvent("compositionend");
      await page.clock.runFor(300);
      await expect.poll(() => searchRequests).toEqual(["不存在"]);
      await expect(search).toBeFocused();
      await expect(search).toHaveValue("不存在");

      finishSearch();
      await expect(page.getByRole("heading", { name: "没有匹配结果" })).toBeVisible();
      await expect(page.getByText("还没有任务", { exact: true })).toHaveCount(0);
      await expect(search).toBeFocused();
      expect(routeNavigations).toEqual([]);

      await page.getByRole("button", { name: "清除筛选", exact: true }).click();
      await expect(search).toHaveValue("");
      await expect(taskRow).toBeVisible();
    } finally {
      finishSearch();
    }
  });
}

test("移动端的高优先待办统计覆盖所有页面并排除已完成任务", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: {} }));
  const tasks: Task[] = Array.from({ length: 52 }, (_, index) => ({
    ...task,
    id: `task-${index}`,
    title: `任务 ${index}`,
    createdAt: new Date(Date.UTC(2026, 7, 17, 8, index)).toISOString(),
    status: index === 51 ? "done" : "todo",
    priority: index >= 50 ? "high" : "medium",
  }));
  await page.addInitScript((items) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify(items)), tasks);
  await page.goto("/tasks");
  const stats = page.locator('[aria-label="工作区任务统计"] .mobile-task-list__stat strong');
  await expect(stats).toHaveText(["51", "1", "1"]);
  await expect(page.getByRole("link", { name: /任务 50/ })).toHaveCount(0);
  await page.getByRole("button", { name: "下一页" }).click();
  await expect(page.getByRole("link", { name: /任务 50/ })).toBeVisible();
  await expect(stats).toHaveText(["51", "1", "1"]);
});

test("Electron 本地首次读取失败后可以从任务页重新加载", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 844 });
  await page.addInitScript((item) => {
    let available = false;
    window.addEventListener("taskflow-test-workspace-ready", () => {
      available = true;
    });
    window.taskflowDesktop = {
      isDesktop: true,
      platform: "win32",
      version: "test",
      auth: { get: async () => null },
      shell: {
        menu: async () => {},
        theme: async () => {},
        onSettings: () => () => {},
        onTasksChanged: () => () => {},
      },
      workspace: { get: async () => ({ accountId: "local:device", syncEnabled: false }) },
      localTasks: {
        list: async () => {
          if (!available) throw new Error("本地任务暂时无法读取");
          return [item];
        },
      },
    } as unknown as TaskflowDesktopBridge;
  }, task);
  await page.goto("/tasks");
  const alert = page.getByRole("alert").filter({ hasText: "本地任务暂时无法读取" });
  await expect(alert).toBeVisible();
  await expect(page.getByText("还没有任务", { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("taskflow-test-workspace-ready")));
  await alert.getByRole("button", { name: "重新加载" }).click();
  await expect(page.getByRole("row", { name: /示例任务/ })).toBeVisible();
  await expect(alert).toHaveCount(0);
});
