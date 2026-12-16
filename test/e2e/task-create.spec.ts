import { expect, test } from "@playwright/test";
import type { TaskFormValues } from "../../src/features/tasks/schemas/task-schema";

const authEnvelope = {
  user: {
    id: "e2e-user",
    email: "e2e@example.com",
    name: "E2E User",
    emailVerified: true,
  },
  profile: {
    id: "e2e-user",
    fullName: "E2E User",
    email: "e2e@example.com",
  },
  session: {
    expire: "2026-12-31T23:59:59.000Z",
  },
};

for (const width of [1440, 390]) {
  test(`编辑任务在 ${width}px 下逐项核对并发修改，用户再次保存才写入`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route("**/api/auth/me", (route) => route.fulfill({ json: authEnvelope }));
    await page.route("**/api/assistant/availability", (route) => route.fulfill({ json: { enabled: false } }));
    let task = {
      id: "edit-conflict",
      title: "周会",
      description: "原内容",
      tags: [],
      status: "todo",
      priority: "medium",
      createdAt: "2026-01-01T12:00:00.000Z",
      updatedAt: "2026-01-01T12:00:00.000Z",
    };
    const latest = {
      ...task,
      title: "云端会议",
      description: "云端补充的会议记录\n" + "需要核对的细节".repeat(64),
      priority: "high",
      updatedAt: "2026-01-02T12:00:00.000Z",
    };
    const submissions: TaskFormValues[] = [];
    await page.route("**/api/tasks/edit-conflict", (route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: { task } });
      if (route.request().method() !== "PATCH") return route.abort();
      const input = route.request().postDataJSON() as TaskFormValues;
      submissions.push(input);
      if (submissions.length === 1) {
        task = latest;
        return route.fulfill({ status: 409, json: { message: "已有其他修改" } });
      }
      task = { ...latest, title: input.title, description: input.description };
      return route.fulfill({ json: { task } });
    });
    await page.goto("/tasks/edit-conflict?edit=true");
    const dialog = page.getByRole("dialog", { name: "调整这条任务" });
    await dialog.getByRole("textbox", { name: "任务名称" }).fill("我的会议");
    await dialog.getByRole("textbox", { name: "备注" }).fill("需要保留的提纲");
    const save = dialog.getByRole("button", { name: "保存修改", exact: true });
    await save.click();
    const comparison = dialog.getByRole("region", { name: "核对其他修改" });
    await expect(comparison).toContainText("云端补充的会议记录");
    await expect(comparison).toBeFocused();
    await expect(page.getByText("更新失败", { exact: true })).toHaveCount(0);
    await expect(save).toBeDisabled();
    expect(submissions[0].editBase).toMatchObject({ id: task.id, title: "周会", description: "原内容" });
    await comparison.scrollIntoViewIfNeeded();
    expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await testInfo.attach("编辑冲突对比", { body: await page.screenshot(), contentType: "image/png" });
    await comparison.getByRole("button", { name: "采用最新任务名称" }).click();
    await comparison.getByRole("button", { name: "保留我的备注说明" }).click();
    expect(submissions).toHaveLength(1);
    await save.click();
    await expect(dialog).not.toBeVisible();
    expect(submissions).toHaveLength(2);
    expect(submissions[1]).toMatchObject({
      title: "云端会议",
      description: "需要保留的提纲",
      editBase: { title: latest.title, description: latest.description, priority: "medium" },
    });
  });
}

test.describe("创建任务", () => {
  test.use({
    viewport: {
      width: 1440,
      height: 900,
    },
  });

  test("登录用户可以创建任务并在列表中看到它", async ({ page }) => {
    await page.route("**/api/auth/me", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(authEnvelope),
      });
    });

    let tasks: Array<Record<string, unknown>> = [];

    await page.route("**/api/tasks**", async (route) => {
      const method = route.request().method();

      if (method === "GET") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            tasks,
            total: tasks.length,
            page: 1,
            pageSize: 50,
            hasNext: false,
            categoryCounts: {
              near: 0,
              active: tasks.filter((task) => task.status !== "done").length,
              done: tasks.filter((task) => task.status === "done").length,
              all: tasks.length,
            },
          }),
        });
        return;
      }

      if (method === "POST") {
        const input = route.request().postDataJSON() as {
          title: string;
          description: string;
          status: "todo" | "in_progress" | "done";
          priority: "low" | "medium" | "high";
          tags?: string;
          dueDate?: string;
        };

        const createdTask = {
          id: "task-e2e-1",
          title: input.title,
          description: input.description,
          status: input.status,
          priority: input.priority,
          tags: input.tags ? input.tags.split(/[，,]/).map((tag) => tag.trim()) : [],
          dueDate: input.dueDate || undefined,
          createdAt: "2026-08-13T10:00:00.000Z",
          updatedAt: "2026-08-13T10:00:00.000Z",
        };

        tasks = [createdTask];

        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({ task: createdTask }),
        });
        return;
      }

      await route.abort();
    });

    await page.goto("/tasks");
    await page.setViewportSize({ width: 1440, height: 620 });

    await expect(page.getByRole("heading", { name: "任务", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "打开账号菜单" })).toContainText("E2E User");

    await page.getByRole("button", { name: "新建任务", exact: true }).click();

    await expect(page.locator("html")).toHaveCSS("overflow", "hidden");
    await expect(page.locator("body")).toHaveCSS("position", "fixed");
    await expect(page.locator(".task-dialog")).toHaveCSS("overflow-y", "auto");

    await page.getByRole("textbox", { name: "任务名称" }).fill("完成 E2E 学习");

    await page.getByRole("textbox", { name: "备注" }).fill("使用 Playwright 验证任务创建流程");

    await page.getByRole("button", { name: "具体描述" }).click();

    const taskDialog = page.getByRole("dialog");
    const initialDialogScrollTop = await taskDialog.evaluate((element) => element.scrollTop);
    await taskDialog.hover();
    await page.mouse.wheel(0, 420);
    await expect
      .poll(() => taskDialog.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(initialDialogScrollTop);

    await taskDialog.getByRole("button", { name: /明天/ }).click();
    await expect(taskDialog.locator('input[name="dueDate"]')).not.toHaveValue("");

    await taskDialog.getByRole("button", { name: "选择具体日期" }).click();
    await expect(page.getByRole("dialog", { name: "选择截止日期" })).toBeVisible();
    await taskDialog.getByRole("button", { name: "选择具体日期" }).click();

    await page.getByRole("textbox", { name: "标签" }).fill("测试，学习");

    await page.getByRole("button", { name: "创建任务", exact: true }).click();

    const taskTable = page.getByRole("table", { name: "任务列表" });

    await expect(taskTable.getByText("完成 E2E 学习", { exact: true })).toBeVisible();

    await expect(taskTable.getByText("测试", { exact: true })).toBeVisible();
    await expect(taskTable.getByText("学习", { exact: true })).toBeVisible();
  });
});
