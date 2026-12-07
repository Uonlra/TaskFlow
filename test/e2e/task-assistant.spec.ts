import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";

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

async function openTaskList(
  page: Page,
  layout: "desktop" | "mobile",
  assistantAvailable = true,
  tasks: Task[] = layout === "desktop" ? [seededTask] : [],
) {
  await page.clock.setFixedTime(new Date(timestamp));
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: { user, profile: { ...user, fullName: user.name }, session: { expire: "2027-01-01T00:00:00Z" } },
    }),
  );
  const availabilityRequests: string[] = [];
  await page.route("**/api/assistant/availability", (route) => {
    availabilityRequests.push(route.request().method());
    return route.fulfill({ json: { enabled: assistantAvailable } });
  });
  const creates: TaskFormValues[] = [];
  const createKeys: (string | null)[] = [];
  const savedByKey = new Map<string, Task>();
  const faults = { dropFirstCreateResponse: false, failListReads: false };
  const filteredReadsAfterCreate: string[][] = [];
  await page.route("**/api/tasks**", async (route) => {
    const request = route.request();
    const { pathname: path, searchParams } = new URL(request.url());
    if (path === "/api/tasks" && request.method() === "GET") {
      if (searchParams.has("page") && faults.failListReads) {
        await route.fulfill({ status: 503, json: { message: "列表暂时不可用。" } });
        return;
      }
      const mediumOnly = searchParams.get("priority") === "medium";
      const visible = mediumOnly ? tasks.filter((task) => task.priority === "medium") : tasks;
      if (mediumOnly && creates.length) filteredReadsAfterCreate.push(visible.map((task) => task.id));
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
      const key = await request.headerValue("Idempotency-Key");
      creates.push(input);
      createKeys.push(key);
      const previous = key && savedByKey.get(key);
      if (previous) {
        await route.fulfill({ status: 200, json: { task: previous } });
        return;
      }
      const id = creates.length === 1 ? "assistant-task" : `assistant-task-${creates.length}`;
      const task: Task = { ...input, id, tags: [], createdAt: timestamp };
      tasks.unshift(task);
      if (key) savedByKey.set(key, task);
      if (faults.dropFirstCreateResponse && creates.length === 1) {
        await route.abort("connectionreset");
        return;
      }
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
  await expect(page.getByRole("button", { name: /^(新建任务|新增任务)$/ })).toBeVisible();
  return { creates, createKeys, tasks, faults, availabilityRequests, filteredReadsAfterCreate };
}

async function attachScreenshot(page: Page, info: TestInfo, file: string, label: string) {
  const path = info.outputPath(file);
  await page.screenshot({ path, animations: "disabled" });
  await info.attach(label, { path, contentType: "image/png" });
}

type Point = { x: number; y: number };

function bubbleCenter(bubble: Locator) {
  return bubble.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  });
}

async function dragBubble(page: Page, bubble: Locator, end: Point, touch: boolean) {
  const start = await bubbleCenter(bubble);
  if (touch) {
    // Playwright's touchscreen API supports taps. Chromium's native input also exercises touch drags.
    const session = await page.context().newCDPSession(page);
    try {
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await session.detach();
    }
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await page.mouse.up();
  }
}

function fullyOnScreen(locator: Locator) {
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return (
      box.width > 0 &&
      box.height > 0 &&
      box.left >= 0 &&
      box.top >= 0 &&
      box.right <= innerWidth &&
      box.bottom <= innerHeight
    );
  });
}

for (const [layout, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 390, height: 844 }],
] as const) {
  test.describe(layout, () => {
    test.use({
      viewport,
      hasTouch: layout === "mobile",
      timezoneId: "Asia/Shanghai",
      contextOptions: { reducedMotion: "reduce" },
    });

    const scenario = previewEnabled ? "悬浮助手保留草稿，确认后创建一次并打开任务详情" : "预览关闭时任务页保留手动新建";
    test(scenario, async ({ page }, testInfo) => {
      const { creates, filteredReadsAfterCreate, availabilityRequests } = await openTaskList(page, layout);
      const instruction = "周五前发送供应商对账清单，优先级高";
      const draftRequests: unknown[] = [];
      await page.route("**/api/assistant/task-draft", (route) => {
        expect(route.request().method()).toBe("POST");
        draftRequests.push(route.request().postDataJSON());
        return route.fulfill({
          json: {
            kind: "draft",
            draft: { title: "发送供应商对账清单", dueDate: "2026-12-04", priority: "high" },
            notices: [],
          },
        });
      });
      const launcher = page.getByRole("button", { name: "AI 助手", exact: true });
      if (previewEnabled) await expect(launcher).toBeVisible();
      else await expect(launcher).toHaveCount(0);
      await attachScreenshot(page, testInfo, `${layout}-${previewEnabled ? "list" : "preview-off"}.png`, "任务列表");
      if (!previewEnabled) return;
      expect(availabilityRequests).toContain("GET");
      await launcher.click();
      const panel = page.getByRole("dialog", { name: "AI 助手" });
      await panel.getByLabel("任务指令").fill(instruction);
      expect(draftRequests).toHaveLength(0);
      expect(creates).toHaveLength(0);
      await panel.getByRole("button", { name: "生成草稿" }).click();
      const title = panel.getByLabel("任务标题");
      const dueDate = panel.getByLabel("截止日期");
      const priority = panel.getByRole("combobox", { name: /优先级/ });
      await expect(title).toHaveValue("发送供应商对账清单");
      expect(draftRequests).toEqual([{ text: instruction, timeZone: "Asia/Shanghai" }]);
      expect(creates).toHaveLength(0);
      await expect(dueDate).toHaveValue("2026-12-04");
      await expect(priority).toHaveValue("high");
      const editedTitle = "发送供应商十二月对账清单";
      await title.fill(editedTitle);
      await dueDate.fill("2026-12-07");
      await priority.selectOption("low");
      await page.setViewportSize(layout === "desktop" ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      await expect(title).toHaveValue(editedTitle);
      await panel.getByRole("button", { name: "收起 AI 助手" }).click();
      await expect(panel).toBeHidden();
      await expect(launcher).toHaveCount(1);
      await expect(launcher).toBeFocused();
      await launcher.click();
      await expect(panel.getByLabel("任务指令")).toHaveValue(instruction);
      await expect(title).toHaveValue(editedTitle);
      await expect(dueDate).toHaveValue("2026-12-07");
      await expect(priority).toHaveValue("low");
      await page.setViewportSize(viewport);
      await attachScreenshot(page, testInfo, `${layout}-draft.png`, "可编辑草稿");
      expect(creates).toHaveLength(0);

      await panel.getByRole("button", { name: "确认创建" }).dblclick();
      const detail = panel.getByRole("link", { name: "查看任务" });
      await expect(detail).toHaveAttribute("href", "/tasks/assistant-task");
      expect(creates).toHaveLength(1);
      expect(creates[0]).toMatchObject({
        title: editedTitle,
        dueDate: "2026-12-07",
        priority: "low",
        status: "todo",
      });
      if (layout === "desktop") await expect.poll(() => filteredReadsAfterCreate.at(-1)).toEqual(["seed-task"]);
      await detail.click();
      await expect(page).toHaveURL(/\/tasks\/assistant-task$/);
      await expect(panel).toBeHidden();
      await expect(page.getByRole("heading", { name: editedTitle, exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("heading", { name: editedTitle, exact: true })).toBeVisible();
      expect(creates).toHaveLength(1);
    });

    test("助手按关键词跨列表筛选搜索任务并打开详情", async ({ page }, testInfo) => {
      test.skip(!previewEnabled, "需要启用助手预览");
      const meeting: Task = {
        ...seededTask,
        id: "meeting",
        title: "整理周会记录",
        description: "汇总团队决定和后续事项。",
        priority: "high",
      };
      const agenda: Task = {
        ...seededTask,
        id: "agenda",
        title: "准备下周议程",
        tags: ["周会"],
        status: "in_progress",
      };
      const { creates } = await openTaskList(page, layout, true, [seededTask, meeting, agenda]);
      const queries: string[] = [];
      let modelRequests = 0;
      await page.route("**/api/assistant/task-draft", (route) => {
        modelRequests++;
        return route.abort();
      });
      await page.route("**/api/assistant/task-search?**", async (route) => {
        const request = route.request();
        expect(request.method()).toBe("GET");
        const query = new URL(request.url()).searchParams.get("query") ?? "";
        queries.push(query);
        const tasks = (query === "周会" ? [meeting, agenda] : []).map(({ id, title, status, priority }) => ({
          id,
          title,
          status,
          priority,
        }));
        await route.fulfill({ json: { tasks, page: 1, total: tasks.length, hasNext: false } });
      });
      await page.getByRole("button", { name: "AI 助手", exact: true }).click();
      const panel = page.getByRole("dialog", { name: "AI 助手" });
      const submit = panel.getByRole("button", { name: "搜索", exact: true });
      if (layout === "desktop") {
        await panel.getByLabel("任务指令").fill("帮我找周会相关的任务");
      } else {
        await panel.getByRole("button", { name: "搜索任务", exact: true }).click();
        const field = panel.getByRole("searchbox", { name: "关键词" });
        await field.fill("未匹配的词");
        await submit.click();
        await expect(panel.getByText(/没有找到/)).toBeVisible();
        await field.fill("周会");
      }
      await submit.click();
      const result = panel.getByRole("link", { name: meeting.title, exact: true });
      await expect(result).toHaveAttribute("href", "/tasks/meeting");
      await expect(panel.getByRole("link", { name: agenda.title, exact: true })).toBeVisible();
      await expect(panel.getByText(seededTask.title, { exact: true })).toHaveCount(0);
      expect([...new Set(queries)]).toEqual(layout === "desktop" ? ["周会"] : ["未匹配的词", "周会"]);
      await attachScreenshot(page, testInfo, `${layout}-search.png`, "任务搜索结果");
      await result.click();
      await expect(page.getByRole("heading", { name: meeting.title, exact: true })).toBeVisible();
      await expect(panel).toBeHidden();
      expect(creates).toHaveLength(0);
      expect(modelRequests).toBe(0);
    });

    test("创建回执丢失后刷新并重新核对，列表重刷只读取已保存的任务", async ({ page }, testInfo) => {
      test.skip(!previewEnabled, "需要启用助手预览");
      const { creates, createKeys, tasks, faults } = await openTaskList(page, layout);
      const title = "确认下周交接清单";
      await page.route("**/api/assistant/task-draft", (route) =>
        route.fulfill({ json: { kind: "draft", draft: { title, dueDate: null, priority: "medium" }, notices: [] } }),
      );
      const launcher = page.getByRole("button", { name: "AI 助手", exact: true });
      const panel = page.getByRole("dialog", { name: "AI 助手" });
      await launcher.click();
      await panel.getByLabel("任务指令").fill(title);
      await panel.getByRole("button", { name: "生成草稿" }).click();
      await expect(panel.getByLabel("任务标题")).toHaveValue(title);
      faults.dropFirstCreateResponse = true;
      await panel.getByRole("button", { name: "确认创建" }).click();
      const verify = panel.getByRole("button", { name: "重新核对" });
      await expect(verify).toBeVisible();
      expect(createKeys).toHaveLength(1);
      expect(createKeys[0]).toMatch(/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i);
      expect(tasks.filter((task) => task.title === title)).toHaveLength(1);

      await page.reload();
      await launcher.click();
      await expect(verify).toBeVisible();
      expect(creates).toHaveLength(1);
      await attachScreenshot(page, testInfo, `${layout}-pending.png`, "刷新后恢复的待核对任务");
      faults.failListReads = true;
      await verify.click();
      const reloadList = panel.getByRole("button", { name: "重新加载列表" });
      await expect(reloadList).toBeVisible();
      await expect(panel.getByRole("link", { name: "查看任务" })).toHaveAttribute("href", "/tasks/assistant-task");
      expect(createKeys).toEqual([createKeys[0], createKeys[0]]);
      expect(creates).toEqual([creates[0], creates[0]]);
      expect(tasks.filter((task) => task.title === title)).toHaveLength(1);
      await attachScreenshot(page, testInfo, `${layout}-reload.png`, "任务已保存且列表读取暂时失败");

      faults.failListReads = false;
      const nextRead = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.pathname === "/api/tasks" &&
          url.searchParams.has("page") &&
          response.request().method() === "GET" &&
          response.ok()
        );
      });
      await reloadList.click();
      await nextRead;
      await expect(reloadList).toBeHidden();
      await panel.getByRole("button", { name: "收起 AI 助手" }).click();
      const taskList =
        layout === "desktop"
          ? page.getByRole("table", { name: "任务列表" })
          : page.getByRole("region", { name: "移动端任务列表" });
      await expect(taskList.getByText(title, { exact: true })).toBeVisible();
      expect(creates).toHaveLength(2);
      expect(tasks.filter((task) => task.title === title)).toHaveLength(1);
    });

    test("气泡可拖动、刷新记位，并在列表与详情之间保留输入", async ({ page }, testInfo) => {
      test.skip(!previewEnabled, "需要启用助手预览");
      const { creates } = await openTaskList(page, layout, true, [seededTask]);
      const bubble = page.getByRole("button", { name: "AI 助手", exact: true });
      const panel = page.getByRole("dialog", { name: "AI 助手" });
      await expect(bubble).toBeVisible();
      const positions = [
        { x: viewport.width / 2, y: viewport.height / 2 },
        { x: 60, y: 60 },
        { x: viewport.width - 60, y: 60 },
        { x: 60, y: viewport.height - 60 },
        { x: viewport.width - 60, y: viewport.height - 60 },
      ];
      for (const point of positions) {
        await dragBubble(page, bubble, point, layout === "mobile");
        await expect.poll(() => bubbleCenter(bubble)).toEqual(point);
        await expect(panel).toBeHidden();
        if (layout === "mobile") await bubble.tap();
        else await bubble.click();
        await expect(panel).toBeVisible();
        await expect.poll(() => fullyOnScreen(panel)).toBe(true);
        await panel.getByRole("button", { name: "收起 AI 助手" }).click();
        await expect(panel).toBeHidden();
      }

      const saved = await bubbleCenter(bubble);
      await page.reload();
      await expect(bubble).toBeVisible();
      await expect.poll(() => bubbleCenter(bubble)).toEqual(saved);
      await bubble.focus();
      await page.keyboard.press("Enter");
      const field = panel.getByLabel("任务指令");
      const draftText = "准备本周交接清单";
      const editedTitle = "整理交接清单终稿";
      await page.route("**/api/assistant/task-draft", (route) =>
        route.fulfill({
          json: { kind: "draft", draft: { title: draftText, dueDate: null, priority: "low" }, notices: [] },
        }),
      );
      await field.fill(draftText);
      await panel.getByRole("button", { name: "生成草稿" }).click();
      await panel.getByLabel("任务标题").fill(editedTitle);
      await page.keyboard.press("Escape");
      await expect(bubble).toBeFocused();
      if (layout === "desktop") await page.getByRole("button", { name: "打开任务详情" }).click();
      else await page.getByRole("link", { name: new RegExp(seededTask.title) }).tap();
      await expect(page).toHaveURL(/\/tasks\/seed-task$/);
      await expect(page.getByRole("heading", { name: seededTask.title, exact: true })).toBeVisible();
      await expect(bubble).toHaveCount(1);
      await expect.poll(() => bubbleCenter(bubble)).toEqual(saved);
      await bubble.click();
      await expect(field).toHaveValue(draftText);
      await expect(panel.getByLabel("任务标题")).toHaveValue(editedTitle);
      await attachScreenshot(page, testInfo, `${layout}-anchored.png`, "任务详情的助手面板");
      await panel.getByRole("button", { name: "收起 AI 助手" }).click();
      await page.setViewportSize(layout === "mobile" ? { width: 844, height: 390 } : { width: 700, height: 500 });
      await expect.poll(() => fullyOnScreen(bubble)).toBe(true);
      await bubble.click();
      await expect(field).toHaveValue(draftText);
      await expect.poll(() => fullyOnScreen(panel)).toBe(true);
      await panel.getByRole("button", { name: "确认创建" }).click();
      await panel.getByRole("link", { name: "查看任务" }).click();
      await expect(panel).toBeHidden();
      await expect(page.getByRole("heading", { name: editedTitle, exact: true })).toBeVisible();
      expect(creates).toHaveLength(1);
    });
  });
}

test.describe("服务端可用性和手动回退", () => {
  test.skip(!previewEnabled, "需要启用助手预览");
  test.use({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Shanghai" });

  test("已登录但服务端未开放助手时仍可以手动新建", async ({ page }) => {
    const { availabilityRequests } = await openTaskList(page, "mobile", false);
    await expect.poll(() => availabilityRequests).toContain("GET");
    await expect(page.getByRole("button", { name: "AI 助手", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "新增任务", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "任务名称" })).toBeVisible();
  });

  test("助手要求澄清后可改写指令，超时后原文可带到手动草稿", async ({ page }, testInfo) => {
    const { creates } = await openTaskList(page, "mobile");
    const first = "核对预算，还要另外建一个预订会议室的任务";
    const revised = "周四下班前请核对十二月预算清单";
    const requests: string[] = [];
    await page.route("**/api/assistant/task-draft", (route) => {
      const input = route.request().postDataJSON();
      requests.push(input.text);
      return input.text === first
        ? route.fulfill({ json: { kind: "clarify", reason: "multiple_tasks" } })
        : route.fulfill({ status: 504, json: { code: "MODEL_TIMEOUT", message: "生成草稿超时，请重试或手动填写。" } });
    });
    await page.getByRole("button", { name: "AI 助手", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "AI 助手" });
    const text = panel.getByRole("textbox", { name: "任务指令" });
    const generate = panel.getByRole("button", { name: "生成草稿" });
    await text.fill(first);
    await generate.click();
    await expect(panel.getByText("请一次描述一条要创建的任务。")).toBeVisible();
    await expect(text).toHaveValue(first);
    await text.fill(revised);
    await generate.click();
    await expect(panel.getByText(/生成草稿超时/)).toBeVisible();
    await expect(text).toHaveValue(revised);
    await panel.getByRole("button", { name: "手动填写" }).click();
    await expect(panel.getByRole("textbox", { name: "任务描述" })).toHaveValue(revised);
    await panel.getByRole("textbox", { name: "任务标题" }).fill("核对十二月预算清单");
    await attachScreenshot(page, testInfo, "mobile-manual.png", "模型超时后手动填写");
    expect(creates).toHaveLength(0);
    await panel.getByRole("button", { name: "确认创建" }).click();
    await expect(panel.getByRole("link", { name: "查看任务" })).toBeVisible();
    expect(creates).toHaveLength(1);
    expect(creates[0]).toMatchObject({ title: "核对十二月预算清单", description: revised });
    expect(requests).toEqual([first, revised]);
  });
});
