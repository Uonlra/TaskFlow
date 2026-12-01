import { expect, test } from "@playwright/test";

const WIDTHS = [
  { label: "桌面", width: 1440 },
  { label: "中等宽度", width: 820 },
  { label: "移动端", width: 390 },
] as const;

test.describe("认证页布局与视觉回归", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/auth/lookup?**", (route) => route.fulfill({ json: { status: "registered" } }));
  });

  for (const { label, width } of WIDTHS) {
    test(`${label}（${width}px）下不出现横向溢出`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/login");
      await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();

      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        notebookInside: (() => {
          const notebook = document.querySelector(".auth-notebook");
          const showcase = document.querySelector(".auth-showcase");
          if (!notebook || !showcase) return true;
          const a = notebook.getBoundingClientRect();
          const b = showcase.getBoundingClientRect();
          return a.left >= b.left - 1 && a.right <= b.right + 1;
        })(),
        shellInside: (() => {
          const shell = document.querySelector(".auth-form-shell");
          const panel = document.querySelector(".auth-form-panel");
          if (!shell || !panel) return true;
          const a = shell.getBoundingClientRect();
          const b = panel.getBoundingClientRect();
          return a.left >= b.left - 1 && a.right <= b.right + 1;
        })(),
      }));

      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
      expect(metrics.notebookInside).toBe(true);
      expect(metrics.shellInside).toBe(true);
    });
  }

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
  ]) {
    test(`登录与注册来回切换时任务本保持原位（${viewport.width} × ${viewport.height}）`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto("/login?next=%2Fstats");
      const notebook = page.getByRole("region", { name: "今日计划示例" });
      const top = () => notebook.evaluate((el) => el.getBoundingClientRect().top);
      const initialTop = await top();
      const task = notebook.getByRole("button", { name: /完成项目设计稿/ });
      await task.press("Space");
      await expect(notebook.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");

      await page.getByRole("link", { name: "立即注册" }).click();
      await expect(page.getByRole("heading", { name: "创建账号" })).toBeVisible();
      expect(await top()).toBeCloseTo(initialTop, 0);
      await expect(task).toHaveAttribute("aria-pressed", "true");

      await page.getByRole("link", { name: "去登录" }).click();
      await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
      expect(await top()).toBeCloseTo(initialTop, 0);
      await task.press("Enter");
      await expect(notebook.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    });
  }

  test("登录与注册页都只有一个 h1，且没有标题层级跳跃", async ({ page }) => {
    for (const [path, title] of [
      ["/login", "欢迎回来"],
      ["/register", "创建账号"],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();

      const levels = await page.evaluate(() =>
        [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((el) => Number(el.tagName.slice(1))),
      );
      expect(levels.filter((level) => level === 1)).toHaveLength(1);
      expect(levels[0]).toBe(1);
      levels.slice(1).forEach((level, index) => {
        expect(level - levels[index]).toBeLessThanOrEqual(1);
      });
    }
  });

  test("默认浅色、显式 data-theme=dark 时切换为深色", async ({ page }) => {
    await page.goto("/login");

    const light = await page.evaluate(() => {
      const shell = document.querySelector(".auth-page") as HTMLElement;
      return {
        theme: document.documentElement.dataset.theme ?? null,
        scheme: getComputedStyle(shell).colorScheme,
        background: getComputedStyle(shell).backgroundColor,
      };
    });
    expect(light.theme === null || light.theme === "light").toBe(true);
    expect(light.scheme).toContain("light");

    const dark = await page.evaluate(() => {
      document.documentElement.dataset.theme = "dark";
      const shell = document.querySelector(".auth-page") as HTMLElement;
      return {
        scheme: getComputedStyle(shell).colorScheme,
        background: getComputedStyle(shell).backgroundColor,
      };
    });
    expect(dark.scheme).toContain("dark");
    expect(dark.background).not.toBe(light.background);
    await page.screenshot({ path: "test-results/auth-dark.png", fullPage: true });
  });

  test("占位符在浅色与深色下都具备足够对比度", async ({ page }) => {
    await page.goto("/login");

    const light = await page.evaluate(() => {
      const input = document.querySelector(".auth-control input");
      return input ? getComputedStyle(input, "::placeholder").color : null;
    });
    expect(light).toBe("rgb(107, 112, 117)");

    const dark = await page.evaluate(() => {
      document.documentElement.dataset.theme = "dark";
      const input = document.querySelector(".auth-control input");
      return input ? getComputedStyle(input, "::placeholder").color : null;
    });
    expect(dark).toBe("rgb(152, 162, 179)");
  });

  test("注册页密码强度条随输入更新分段数量", async ({ page }) => {
    await page.goto("/register");

    const password = page.locator('input[name="password"]');
    await password.fill("password");
    await expect(page.getByText("密码强度：弱")).toBeVisible();
    await expect(page.locator('.auth-strength[data-score="1"]')).toBeVisible();

    await password.fill("Abc12345!xyz");
    await expect(page.getByText("密码强度：强")).toBeVisible();
    await expect(page.locator('.auth-strength[data-score="3"]')).toBeVisible();
  });
});
