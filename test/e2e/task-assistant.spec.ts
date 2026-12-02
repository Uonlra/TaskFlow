import { expect, test } from "@playwright/test";

import type { TaskFormValues } from "../../src/features/tasks/schemas/task-schema";
import type { Task } from "../../src/features/tasks/types/task.types";

const user = { id: "assistant-test", email: "assistant@example.test", name: "测试用户", emailVerified: true };
const timestamp = "2026-12-02T03:00:00.000Z";
const previewEnabled = process.env.NEXT_PUBLIC_TASK_ASSISTANT_PREVIEW === "1";
const seededTask: Task = {
  id: "seed-task",
  title: "核对项目预算",
  description: "",
  status: "todo",
  priority: "medium",
  tags: [],
  createdAt: timestamp,
};

for (const [layout, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 390, height: 844 }],
] as const) {
  test.describe(layout, () => {
    test.use({ viewport, timezoneId: "Asia/Shanghai", contextOptions: { reducedMotion: "reduce" } });

    const scenario = previewEnabled ? "悬浮助手保留草稿，确认后创建一次并打开任务详情" : "预览关闭时任务页保留手动新建";
    test(scenario, async ({ page }, testInfo) => {
      await page.clock.setFixedTime(new Date(timestamp));
      await page.route("**/api/auth/me", (route) =>
        route.fulfill({
          json: { user, profile: { ...user, fullName: user.name }, session: { expire: "2027-01-01T00:00:00Z" } },
        }),
      );
      const tasks: Task[] = layout === "desktop" ? [seededTask] : [];
      const creates: TaskFormValues[] = [];
      let filteredAfterCreate: string[] | undefined;
      await page.route("**/api/tasks**", async (route) => {
        const request = route.request();
        const { pathname: path, searchParams } = new URL(request.url());
        if (path === "/api/tasks" && request.method() === "GET") {
          const mediumOnly = searchParams.get("priority") === "medium";
          const visible = mediumOnly ? tasks.filter((task) => task.priority === "medium") : tasks;
          if (mediumOnly && creates.length) filteredAfterCreate = visible.map((task) => task.id);
          await route.fulfill({
            json: {
              tasks: visible,
              total: visible.length,
              page: 1,
              pageSize: 50,
              hasNext: false,
              categoryCounts: { near: 0, active: tasks.length, done: 0, all: tasks.length },
            },
          });
        } else if (path === "/api/tasks" && request.method() === "POST") {
          const input: TaskFormValues = request.postDataJSON();
          creates.push(input);
          const task: Task = { ...input, id: "assistant-task", tags: [], createdAt: timestamp };
          tasks.unshift(task);
          await route.fulfill({ status: 201, json: { task } });
        } else if (request.method() === "GET") {
          const task = tasks.find((item) => path === `/api/tasks/${item.id}`);
          await route.fulfill({ status: task ? 200 : 404, json: { task } });
        } else {
          await route.abort();
        }
      });

      const taskPageLoaded = page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/tasks" && response.url().includes("page="),
      );
      await page.goto(layout === "desktop" ? "/tasks?priority=medium" : "/tasks");
      await taskPageLoaded;
      const launcher = page.getByRole("button", { name: "AI 助手", exact: true });
      await expect(page.getByRole("button", { name: /^(新建任务|新增任务)$/ })).toBeVisible();
      if (previewEnabled) await expect(launcher).toBeVisible();
      else await expect(launcher).toHaveCount(0);
      const beforeImage = testInfo.outputPath(`${layout}-${previewEnabled ? "list" : "preview-off"}.png`);
      await page.screenshot({ path: beforeImage, animations: "disabled" });
      await testInfo.attach("任务列表", { path: beforeImage, contentType: "image/png" });
      if (!previewEnabled) return;
      await launcher.click();
      const panel = page.getByRole("dialog", { name: "AI 助手" });
      await panel.getByRole("button", { name: "使用示例" }).click();
      const instruction = await panel.getByLabel("任务指令").inputValue();
      await panel.getByRole("button", { name: "生成草稿" }).click();
      const title = panel.getByLabel("任务标题");
      const dueDate = panel.getByLabel("截止日期");
      const priority = panel.getByRole("combobox", { name: /优先级/ });
      await expect(dueDate).toHaveValue("2026-12-04");
      await expect(priority).toHaveValue("high");
      await title.fill("交项目报告终稿");
      await dueDate.fill("2026-12-07");
      await priority.selectOption("low");
      await page.setViewportSize(layout === "desktop" ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      await expect(title).toHaveValue("交项目报告终稿");
      await panel.getByRole("button", { name: "收起 AI 助手" }).click();
      await expect(panel).toBeHidden();
      await expect(launcher).toHaveCount(1);
      await expect(launcher).toBeFocused();
      await launcher.click();
      await expect(panel.getByLabel("任务指令")).toHaveValue(instruction);
      await expect(title).toHaveValue("交项目报告终稿");
      await expect(dueDate).toHaveValue("2026-12-07");
      await expect(priority).toHaveValue("low");
      await page.setViewportSize(viewport);
      const afterImage = testInfo.outputPath(`${layout}-draft.png`);
      await page.screenshot({ path: afterImage, animations: "disabled" });
      await testInfo.attach("可编辑草稿", { path: afterImage, contentType: "image/png" });
      expect(creates).toHaveLength(0);

      await panel.getByRole("button", { name: "确认创建" }).dblclick();
      const detail = panel.getByRole("link", { name: "查看任务" });
      await expect(detail).toHaveAttribute("href", "/tasks/assistant-task");
      expect(creates).toHaveLength(1);
      expect(creates[0]).toMatchObject({
        title: "交项目报告终稿",
        dueDate: "2026-12-07",
        priority: "low",
        status: "todo",
      });
      if (layout === "desktop") await expect.poll(() => filteredAfterCreate).toEqual(["seed-task"]);
      await detail.click();
      await expect(page).toHaveURL(/\/tasks\/assistant-task$/);
      await expect(page.getByRole("heading", { name: "交项目报告终稿", exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("heading", { name: "交项目报告终稿", exact: true })).toBeVisible();
      expect(creates).toHaveLength(1);
    });
  });
}
