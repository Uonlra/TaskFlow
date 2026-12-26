import { expect, test } from "@playwright/test";

const emptyTaskPage = {
  tasks: [],
  total: 0,
  page: 1,
  pageSize: 50,
  hasNext: false,
  categoryCounts: { near: 0, active: 0, done: 0, all: 0, activeHigh: 0 },
};

test.describe("登录表单", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/auth/lookup?**", (route) => route.fulfill({ json: { status: "registered" } }));
  });

  test("空提交显示字段校验错误", async ({ page }) => {
    await page.goto("/login");

    await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();

    await page.getByRole("button", { name: "登录", exact: true }).click();

    await expect(page.getByText("请输入有效的邮箱地址。")).toBeVisible();

    await expect(page.getByText("密码至少需要 8 位。")).toBeVisible();
  });

  test("登录接口失败时显示错误信息", async ({ page }) => {
    await page.route("**/api/auth/login", async (route) => {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({
          message: "邮箱或密码不正确。",
        }),
      });
    });

    await page.goto("/login");

    await page.getByRole("textbox", { name: "邮箱" }).fill("demo@example.com");
    await page.getByLabel("密码", { exact: true }).fill("password123");
    await page.getByRole("button", { name: "登录", exact: true }).click();

    await expect(page.getByRole("main").getByText("邮箱或密码不正确。", { exact: true })).toBeVisible();
  });

  test("全量任务接口不可用时登录仍返回原页面并读取分页", async ({ page }) => {
    const envelope = { user: { id: "demo", name: "Demo" }, profile: { fullName: "Demo" }, session: null };
    await page.route("**/api/auth/login", (route) => route.fulfill({ json: envelope }));
    await page.route("**/api/auth/me", (route) => route.fulfill({ json: envelope }));
    let fullReads = 0;
    await page.route(/\/api\/tasks(?:\?|$)/, (route) => {
      if (!new URL(route.request().url()).searchParams.has("page")) {
        fullReads++;
        return route.fulfill({ status: 503, json: { message: "全量读取不可用" } });
      }
      return route.fulfill({ json: emptyTaskPage });
    });
    await page.goto("/login?next=%2Ftasks%3Fview%3Dlist");
    await page.getByLabel("邮箱", { exact: true }).fill("demo@example.com");
    await page.getByLabel("密码", { exact: true }).fill("password123");
    const paged = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/tasks" && url.searchParams.has("page");
    });
    await page.getByRole("button", { name: "登录", exact: true }).click();
    expect((await paged).ok()).toBe(true);
    await expect(page).toHaveURL(/\/tasks\?view=list$/);
    await expect(page.getByRole("heading", { name: "还没有任务" })).toBeVisible();
    expect(fullReads).toBe(0);
  });

  test("访客任务保存回执丢失后，可在登录页按原编号重试", async ({ page }) => {
    const envelope = { user: { id: "demo", name: "Demo" }, profile: { fullName: "Demo" }, session: null };
    let logins = 0;
    await page.route("**/api/auth/login", (route) => {
      logins++;
      return route.fulfill({ json: envelope });
    });
    await page.route("**/api/auth/me", (route) =>
      logins ? route.fulfill({ json: envelope }) : route.fulfill({ status: 401, json: {} }),
    );
    let fullReads = 0;
    await page.route(/\/api\/tasks(?:\?|$)/, (route) => {
      if (new URL(route.request().url()).searchParams.has("page")) return route.fulfill({ json: emptyTaskPage });
      fullReads++;
      return route.fulfill({ status: 503, json: { message: "全量读取不可用" } });
    });
    const seen: Array<{ guestTaskId: string; accountId: string }> = [];
    const saved = new Map<string, string>();
    await page.route("**/api/tasks/guest-migration", (route) => {
      const { accountId, guestTaskId } = route.request().postDataJSON();
      seen.push({ accountId, guestTaskId });
      const original = saved.get(guestTaskId);
      if (original) return route.fulfill({ json: { accountId, guestTaskId, taskId: original } });
      saved.set(guestTaskId, "cloud-task");
      return route.abort("failed");
    });
    await page.goto("/login?next=%2Ftasks");
    const key = "u-task-guest-tasks";
    await page.evaluate((key) => {
      sessionStorage.setItem(
        key,
        JSON.stringify([
          {
            id: "guest-task",
            title: "访客任务",
            description: "",
            tags: [],
            status: "todo",
            priority: "medium",
            createdAt: "2026-12-01T00:00:00.000Z",
          },
        ]),
      );
    }, key);
    await page.getByLabel("邮箱", { exact: true }).fill("demo@example.com");
    await page.getByLabel("密码", { exact: true }).fill("password123");
    await page.getByRole("button", { name: "登录", exact: true }).click();
    const retry = page.getByRole("button", { name: "重试迁移" });
    await expect(retry).toBeVisible();
    expect(await page.evaluate((key) => sessionStorage.getItem(key), key)).toContain("guest-task");
    await retry.click();
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(page.getByRole("heading", { name: "还没有任务" })).toBeVisible();
    expect(seen).toEqual([
      { accountId: "demo", guestTaskId: "guest-task" },
      { accountId: "demo", guestTaskId: "guest-task" },
    ]);
    expect(logins).toBe(1);
    expect(fullReads).toBe(0);
    expect(saved.size).toBe(1);
    expect(await page.evaluate((key) => sessionStorage.getItem(key), key)).toBeNull();
  });

  test("密码可以显示和隐藏", async ({ page }) => {
    await page.goto("/login");

    const passwordInput = page.getByLabel("密码", { exact: true });
    const showPasswordButton = page.getByRole("button", { name: "显示密码" });

    await expect(passwordInput).toHaveAttribute("type", "password");
    await expect(showPasswordButton).toHaveAttribute("aria-pressed", "false");

    await showPasswordButton.click();

    await expect(passwordInput).toHaveAttribute("type", "text");
    await expect(page.getByRole("button", { name: "隐藏密码" })).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "隐藏密码" }).click();

    await expect(passwordInput).toHaveAttribute("type", "password");
    await expect(page.getByRole("button", { name: "显示密码" })).toHaveAttribute("aria-pressed", "false");
  });
});

test.describe("找回密码", () => {
  const resetLink = "/reset-password?userId=recovery-user&secret=mock-recovery-secret";

  test("从登录页带入邮箱并申请重置邮件", async ({ page }) => {
    await page.route("**/api/auth/lookup?**", (route) => route.fulfill({ json: { status: "registered" } }));
    await page.route("**/api/auth/recovery", (route) =>
      route.fulfill({ json: { message: "如果该邮箱关联账号，你将收到重置邮件。" } }),
    );

    await page.goto("/login");
    const email = "recovery@example.com";
    await page.getByLabel("邮箱", { exact: true }).fill(email);
    await page.getByRole("link", { name: "忘记密码？" }).click();

    await expect(page).toHaveURL("/forgot-password");
    await expect(page.getByLabel("邮箱", { exact: true })).toHaveValue(email);
    const submitted = page.waitForRequest(
      (request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/auth/recovery",
    );
    await page.getByRole("button", { name: "发送重置邮件" }).click();

    expect((await submitted).postDataJSON()).toEqual({ email });
    await expect(page.getByRole("status").filter({ hasText: "如果该邮箱关联账号，你将收到重置邮件。" })).toBeVisible();
  });

  test("从邮件链接设置新密码，成功后可返回登录", async ({ page }) => {
    await page.route("**/api/auth/recovery", (route) => route.fulfill({ json: { message: "密码已重置。" } }));

    await page.goto(resetLink);
    const password = "new-mock-password";
    await page.getByLabel("新密码", { exact: true }).fill(password);
    await page.getByLabel("确认新密码", { exact: true }).fill(password);
    const submitted = page.waitForRequest(
      (request) => request.method() === "PUT" && new URL(request.url()).pathname === "/api/auth/recovery",
    );
    await page.getByRole("button", { name: "重置密码", exact: true }).click();

    expect((await submitted).postDataJSON()).toEqual({
      userId: "recovery-user",
      secret: "mock-recovery-secret",
      password,
      confirmPassword: password,
    });
    await expect(page.getByRole("heading", { name: "密码已重置" })).toBeVisible();
    await page.getByRole("link", { name: "返回登录" }).click();
    await expect(page).toHaveURL("/login?reason=password-reset");
  });

  test("邮件链接失效后可重新申请", async ({ page }) => {
    await page.route("**/api/auth/recovery", (route) =>
      route.fulfill({
        status: 400,
        json: { code: "invalid_recovery_link", message: "重置链接无效或已过期。" },
      }),
    );

    await page.goto(resetLink);
    await page.getByLabel("新密码", { exact: true }).fill("new-mock-password");
    await page.getByLabel("确认新密码", { exact: true }).fill("new-mock-password");
    await page.getByRole("button", { name: "重置密码", exact: true }).click();

    await expect(page.getByRole("heading", { name: "重置链接已失效" })).toBeVisible();
    await page.getByRole("link", { name: "重新申请链接" }).click();
    await expect(page).toHaveURL("/forgot-password");
  });
});
