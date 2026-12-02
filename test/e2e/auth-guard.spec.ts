import { expect, test } from "@playwright/test";

test.describe("未登录访问工作区", () => {
  test("收起侧边栏后，导航标签跟随键盘焦点和鼠标悬停", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 310 });
    await page.goto("/tasks");
    const sidebar = page.getByRole("complementary", { name: "主导航" });
    await sidebar.getByRole("button", { name: "收起侧边栏" }).click();
    const nav = sidebar.getByRole("navigation", { name: "主导航" });
    const label = sidebar.locator(".dashboard-sidebar-tooltip");

    await page.keyboard.press("Tab");
    await expect(nav.getByRole("link", { name: "总览" })).toBeFocused();
    await expect(label).toHaveText("总览");
    await expect(label).toBeInViewport({ ratio: 1 });

    const stats = nav.getByRole("link", { name: "统计" });
    await stats.hover();
    await expect.poll(() => nav.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(label).toHaveText("统计");
    await expect(label).toBeInViewport({ ratio: 1 });
    const linkBox = (await stats.boundingBox())!;
    const labelBox = (await label.boundingBox())!;
    expect(labelBox.x).toBeGreaterThan(linkBox.x + linkBox.width);
    expect(Math.abs(labelBox.y + labelBox.height / 2 - (linkBox.y + linkBox.height / 2))).toBeLessThan(2);
  });

  test("收起侧边栏后头像菜单完整可见，访客可点击登录", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/settings");
    await page.getByRole("button", { name: "收起侧边栏" }).click();
    await page.getByRole("button", { name: "打开账号菜单" }).click();

    const menu = page.getByRole("menu");
    await expect(menu).toBeInViewport({ ratio: 1 });
    await menu.getByRole("menuitem", { name: "登录" }).click();
    await expect(page).toHaveURL("/login?next=%2Fsettings");
  });

  test("主页访客显示离线状态并可以进入登录页", async ({ context, page }) => {
    await context.clearCookies();

    await page.goto("/");

    await expect(page).toHaveURL(/\/dashboard$/);
    const guestStatus = page.getByRole("status", { name: "访客数据保存状态" });
    await expect(guestStatus).toBeVisible();
    await expect(guestStatus).toContainText("离线访客模式");
    await expect(guestStatus).toContainText("数据临时保存在当前浏览器，关闭后将无法恢复。");

    const loginLink = page.getByRole("link", { name: "登录并同步" });
    await expect(loginLink).toHaveAttribute("href", "/login?next=%2Fdashboard");

    await loginLink.click();

    await expect(page).toHaveURL("/login?next=%2Fdashboard");
    await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
  });

  test("任务页访客保留功能入口并提示临时保存", async ({ context, page }) => {
    await context.clearCookies();

    await page.goto("/tasks");

    await expect(page).toHaveURL(/\/tasks$/);
    await expect(page.getByRole("status", { name: "访客数据保存状态" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "任务", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "新建任务", exact: true })).toBeVisible();

    const loginLink = page.getByRole("link", { name: "登录并同步" });
    await expect(loginLink).toHaveAttribute("href", "/login?next=%2Ftasks");
  });
});
