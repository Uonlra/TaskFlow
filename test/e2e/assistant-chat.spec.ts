import { expect, test, type Page, type Route } from "@playwright/test";

const user = { id: "assistant-test", name: "助手测试", email: "assistant@example.test", emailVerified: true };
const task = {
  id: "work-1",
  title: "准备设计评审",
  status: "in_progress",
  dueDate: "2026-12-30",
  branches: [
    { id: "first", title: "文档" },
    { id: "second", title: "演示" },
  ],
};

type TestCloud = { session: { revision: string; snapshot: Record<string, unknown> } | null; writes: number };

function streamReply(route: Route, chunks: object[]) {
  return route.fulfill({
    contentType: "text/event-stream",
    headers: { "x-vercel-ai-ui-message-stream": "v1" },
    body: chunks.map((chunk) => "data: " + JSON.stringify(chunk) + "\n\n").join("") + "data: [DONE]\n\n",
  });
}

async function mockAssistant(page: Page, configured = true, cloud: TestCloud = { session: null, writes: 0 }) {
  const prompts: Array<{
    messages: Array<{ role: string; parts: Array<{ text: string }> }>;
    includeTasks: boolean;
    focusedTaskId?: string;
  }> = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/me") {
      return route.fulfill({
        json: { user, profile: { ...user, fullName: user.name }, session: { expire: "2099-01-01T00:00:00.000Z" } },
      });
    }
    if (url.pathname === "/api/assistant-chat/deepseek-key") return route.fulfill({ json: { configured } });
    if (url.pathname === "/api/assistant-chat/session") {
      expect(route.request().headers()["x-taskflow-account-id"]).toBe(user.id);
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON();
        if (body.baseRevision !== (cloud.session?.revision ?? null)) return route.fulfill({ status: 409, json: {} });
        cloud.writes++;
        cloud.session = { revision: body.revision, snapshot: body.snapshot };
        return route.fulfill({ json: { revision: body.revision } });
      }
      if (cloud.session && url.searchParams.get("revision") === cloud.session.revision) {
        return route.fulfill({ json: { unchanged: true } });
      }
      return route.fulfill({ json: { session: cloud.session } });
    }
    if (url.pathname === "/api/assistant-chat/tasks") {
      expect(route.request().headers()["x-taskflow-account-id"]).toBe(user.id);
      return route.fulfill({ json: url.searchParams.has("id") ? { task } : { tasks: [task], hasMore: false } });
    }
    if (url.pathname === "/api/assistant-chat") {
      const request = route.request().postDataJSON();
      prompts.push(request);
      const chunks = [
        {
          type: "start",
          messageId: "answer-" + prompts.length,
          messageMetadata: { taskReferences: [{ id: task.id, title: task.title }] },
        },
        { type: "text-start", id: "text" },
        { type: "text-delta", id: "text", delta: "先确认时间，再准备材料。[[task:1]]" },
        { type: "text-end", id: "text" },
        { type: "finish" },
      ];
      return streamReply(route, chunks);
    }
    return route.fulfill({ json: { tasks: [], total: 0, hasNext: false, conflicts: [] } });
  });
  return prompts;
}

function message(page: Page) {
  return page.getByRole("textbox", { name: "消息", exact: true });
}

test("助手接口在真实代理后允许本站请求进入登录校验，拒绝跨站写入", async ({ request, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const send = (source: string) => request.post("/api/assistant-chat", { headers: { origin: source }, data: {} });
  expect((await send(origin)).status()).toBe(401);
  expect((await send("https://other.example")).status()).toBe(403);
});

test("在手机上筛选并跨页勾选待办，只共享确认的 ID，清除后不再附带任务", async ({ page }) => {
  const prompts = await mockAssistant(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const items = Array.from({ length: 13 }, (_, index) => ({
    id: `todo-${index}`,
    title: `工作计划第 ${index + 1} 项`,
    status: "todo",
    priority: index === 0 ? "high" : "medium",
    plannedDate: "2026-12-29",
    dueDate: "2026-12-31",
  }));
  await page.route("**/api/assistant-chat/tasks?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const scope = params.get("backlog");
    if (!scope) return route.fallback();
    const offset = Number(params.get("offset"));
    if (scope === "today") expect(params.get("day")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const rows = items.filter(
      (item) => (scope !== "high" || item.priority === "high") && item.title.includes(params.get("search") ?? ""),
    );
    return route.fulfill({
      json: { tasks: rows.slice(offset, offset + 12), total: rows.length, hasMore: offset + 12 < rows.length },
    });
  });
  await page.goto("/assistant");
  const button = (name: string | RegExp) => page.getByRole("button", { name });
  await button("关联任务").click();
  await button("多项待办").click();
  await button(/^今天$/).click();
  await button("全选本页").click();
  await expect(button("取消本页")).toBeVisible();
  await button("取消本页").click();
  await page.getByRole("checkbox", { name: /工作计划第 2 项/ }).check();
  await button("下一页").click();
  await page.getByRole("checkbox", { name: /工作计划第 13 项/ }).check();
  await button("高优先级").click();
  await button("全选本页").click();
  await button(/^已选 3$/).click();
  await expect(page.getByRole("checkbox")).toHaveCount(3);
  await page.getByRole("checkbox", { name: /工作计划第 1 项/ }).click();
  await expect(page.getByRole("checkbox")).toHaveCount(2);
  expect(await page.getByRole("dialog").evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  await button("确认共享").click();
  await expect(button(/将共享 · 待办 2 项/)).toBeVisible();
  expect(prompts).toHaveLength(0);
  await message(page).fill("安排一下这两项任务");
  await message(page).press("Enter");
  await expect(button("生成任务草稿")).toBeVisible();
  expect(prompts[0]).toMatchObject({ includeTasks: true, taskIds: ["todo-1", "todo-12"] });
  expect(JSON.stringify(prompts[0])).not.toContain("工作计划第");
  await button("取消关联").click();
  await message(page).fill("继续");
  await message(page).press("Enter");
  await expect.poll(() => prompts.length).toBe(2);
  expect(prompts[1].includeTasks).toBe(false);
  expect(prompts[1]).not.toHaveProperty("taskIds");
  await waitForSavedState(page);
});

test("快捷选待办保留跨条件选择，最多 30 项，调整后仍需手动发送", async ({ page }) => {
  const prompts = await mockAssistant(page);
  const items = Array.from({ length: 31 }, (_, index) => ({
    id: `item-${index}`,
    title: `条目 ${index + 1}`,
    status: "todo",
    priority: "low",
  }));
  await page.route("**/api/assistant-chat/tasks?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const offset = Number(params.get("offset"));
    const filtered = items.filter((item) => item.title.includes(params.get("search") ?? ""));
    return route.fulfill({
      json: {
        tasks: filtered.slice(offset, offset + 12),
        total: filtered.length,
        hasMore: offset + 12 < filtered.length,
      },
    });
  });
  await page.goto("/assistant");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await message(page).fill("只安排上午");
  await button("选待办").click();
  for (let i = 0; i < 2; i++) {
    await button("全选本页").click();
    await button("下一页").click();
  }
  await expect(button("全选本页")).toBeDisabled();
  const checkboxes = page.getByRole("checkbox");
  for (let i = 0; i < 6; i++) await checkboxes.nth(i).check();
  await expect(checkboxes.nth(6)).toBeDisabled();
  await expect(button("已选 30")).toBeVisible();
  await checkboxes.first().uncheck();
  await page.getByRole("searchbox", { name: "搜索任务" }).fill("条目 31");
  await expect(checkboxes).toHaveCount(1);
  await checkboxes.first().check();
  await button("确认共享").click();
  await page.getByRole("button", { name: /检查风险/ }).click();
  await expect(message(page)).toHaveValue(/排期风险.*\n只安排上午$/);
  expect(prompts).toHaveLength(0);
  await button("发送").click();
  await expect.poll(() => prompts.length).toBe(1);
  expect(prompts[0]).toMatchObject({ taskIds: items.filter((_, index) => index !== 24).map((row) => row.id) });
  await waitForSavedState(page);
});

test("选择任务后直接对比两条分支，保留输入并隔离此前对话和待办", async ({ page }) => {
  const prompts = await mockAssistant(page);
  await page.goto("/assistant");
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  await message(page).fill("先前的问题");
  await message(page).press("Enter");
  await expect(button("生成任务草稿")).toBeVisible();
  await message(page).fill("尚未提交的问题");
  await button("关联任务").click();
  await button(/准备设计评审/).click();
  await button("对比分支").click();
  await page.getByLabel("基准分支").selectOption("second");
  await expect(page.getByRole("combobox", { name: "对比分支" })).toHaveValue("first");
  await button("近 7 天").click();
  const fromDate = await page.getByLabel("开始日期").inputValue();
  const throughDate = await page.getByLabel("结束日期").inputValue();
  expect(Date.parse(throughDate) - Date.parse(fromDate)).toBe(6 * 86400000);
  await button("确认共享并生成对比").click();
  await expect.poll(() => prompts.length).toBe(2);
  expect(prompts[1]).toMatchObject({
    includeTasks: false,
    focusedEvolutionTaskId: task.id,
    compareBranchId: "first",
    evolutionFilters: { scope: { type: "branch", branchId: "second" }, fromDate, throughDate },
  });
  expect(prompts[1]).not.toHaveProperty("focusedTaskId");
  expect(prompts[1].messages).toHaveLength(1);
  await expect(message(page)).toHaveValue("尚未提交的问题");
  await expect(button(/选择共享内容/)).toBeVisible();
  await waitForSavedState(page);
});

test("小屏长回复从开头阅读，回到最新消息不遮挡正文或发送输入", async ({ page }) => {
  await mockAssistant(page);
  await page.setViewportSize({ width: 320, height: 640 });
  let sends = 0;
  await page.route("**/api/assistant-chat", (route) => {
    sends++;
    return streamReply(route, [
      { type: "start", messageId: "long-reply-" + sends },
      { type: "text-start", id: "text" },
      {
        type: "text-delta",
        id: "text",
        delta: [
          sends === 1 ? "## 本月计划" : "## 后续计划",
          ...Array.from({ length: 30 }, (_, i) => `第 ${i + 1} 天安排`),
          sends === 1 ? "全部安排完毕" : "后续安排完毕",
        ].join("\n\n"),
      },
      { type: "text-end", id: "text" },
      { type: "finish" },
    ]);
  });
  await page.goto("/assistant");
  await message(page).fill("安排这个月的工作");
  await message(page).press("Enter");
  const latest = page.getByRole("button", { name: "回到最新消息" });
  const end = page.getByText("全部安排完毕", { exact: true });
  await expect(end).toBeAttached();
  await waitForSavedState(page);
  await expect(page.getByRole("heading", { name: "本月计划" })).toBeInViewport();
  await expect(end).not.toBeInViewport();
  await expect(latest).toBeInViewport();
  const viewport = await page.getByLabel("对话消息", { exact: true }).boundingBox();
  expect((await latest.boundingBox())!.y).toBeGreaterThanOrEqual(viewport!.y + viewport!.height);
  await message(page).fill("这里还有一个问题");
  await latest.click();
  await expect(end).toBeInViewport();
  await expect(latest).toBeHidden();
  await expect(message(page)).toHaveValue("这里还有一个问题");
  expect(sends).toBe(1);
  await message(page).press("Enter");
  const followUp = page.getByText("后续安排完毕", { exact: true });
  await expect(followUp).toBeAttached();
  await waitForSavedState(page);
  await expect(page.getByRole("heading", { name: "后续计划" })).toBeInViewport();
  await expect(followUp).not.toBeInViewport();
  await page.reload();
  await expect(followUp).toBeInViewport();
  expect(sends).toBe(2);
});

test("回复被截断时可核对关联任务、复制代码、刷新后续写，保留未发输入", async ({ page, context }) => {
  const prompts = await mockAssistant(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route(
    "**/api/assistant-chat",
    (route) =>
      streamReply(route, [
        {
          type: "start",
          messageId: "cut-short",
          messageMetadata: {
            taskReferences: [
              { id: task.id, title: task.title },
              { id: "work-2", title: "整理反馈" },
            ],
          },
        },
        { type: "text-start", id: "t" },
        {
          type: "text-delta",
          id: "t",
          delta:
            "## 执行顺序\n\n1. **先评审**[[task:1]]\n2. 整理反馈[[task:2]]\n\n```js\nconst value = 3;\n```\n\n接下来",
        },
        { type: "text-end", id: "t" },
        { type: "finish", finishReason: "length", messageMetadata: { truncated: true } },
      ]),
    { times: 1 },
  );
  await page.goto("/assistant");
  await message(page).fill("给我具体的安排");
  await message(page).press("Enter");
  await expect(page.getByRole("heading", { name: "执行顺序" })).toBeVisible();
  await expect(page.getByRole("link", { name: /打开任务：整理反馈/ })).toHaveText("2");
  await page.getByText("本轮关联了 2 项任务").click();
  await expect(page.locator("details a")).toHaveCount(2);
  await page.getByRole("button", { name: "复制代码" }).click();
  await expect(page.getByText("已复制")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("const value = 3;");
  await message(page).fill("留着稍后发送");
  await waitForSavedState(page);
  await page.reload();
  await page.getByRole("button", { name: "继续生成" }).click();
  await expect.poll(() => prompts.length).toBe(1);
  expect(prompts[0].messages.at(-1)?.parts[0].text).toContain("从上次中断的位置继续");
  expect(prompts[0].messages[1].parts[0].text).toContain("接下来");
  await expect(message(page)).toHaveValue("留着稍后发送");
  await expect(page.getByRole("button", { name: "继续生成" })).toHaveCount(0);
  await waitForSavedState(page);
});

test("选择过期时可重新勾选并手动重试，原问题只提交一次", async ({ page }) => {
  const prompts = await mockAssistant(page);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.route(
    "**/api/assistant-chat",
    (route) =>
      route.fulfill({
        status: 409,
        json: { code: "selection_changed", message: "ignored" },
      }),
    { times: 1 },
  );
  await page.goto("/assistant");
  await button("关联任务").click();
  await button("多项待办").click();
  await button("全选本页").click();
  await button("确认共享").click();
  await message(page).fill("安排评审");
  await message(page).press("Enter");
  await button("重新选择待办").click();
  await expect(page.getByRole("checkbox")).not.toBeChecked();
  await page.getByRole("checkbox").check();
  await button("确认共享").click();
  expect(prompts).toHaveLength(0);
  await button("重试发送").click();
  await expect(button("生成任务草稿")).toBeVisible();
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toMatchObject({ taskIds: [task.id], messages: [{ role: "user", parts: [{ text: "安排评审" }] }] });
  await waitForSavedState(page);
});

test("模型空回复给出恢复入口，支持编辑后重新发送", async ({ page }) => {
  const prompts = await mockAssistant(page);
  await page.route(
    "**/api/assistant-chat",
    (route) =>
      streamReply(route, [
        { type: "start", messageId: "blank" },
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: "   " },
        { type: "text-end", id: "t" },
        { type: "finish" },
      ]),
    { times: 1 },
  );
  await page.goto("/assistant");
  await message(page).fill("这周呢");
  await message(page).press("Enter");
  await expect(page.getByText(/没有返回可显示的内容/)).toBeVisible();
  await page.getByRole("button", { name: "编辑消息" }).click();
  await page.getByRole("textbox", { name: "编辑失败的消息" }).fill("请安排这周的任务");
  await page.getByRole("button", { name: "发送修改" }).click();
  await expect(page.getByRole("button", { name: "生成任务草稿" })).toBeVisible();
  expect(prompts[0].messages).toEqual([{ role: "user", parts: [{ type: "text", text: "请安排这周的任务" }] }]);
  await waitForSavedState(page);
});

test("配置密钥后带着草稿返回原对话，不在网址或浏览器存储里保存密钥", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "taskflow-session", value: "mock-session", url: baseURL! }]);
  const prompts = await mockAssistant(page, false);
  let configured = false;
  const fixture = "fixture-user-provided-key";
  await page.route("**/api/assistant-chat/deepseek-key", (route) => {
    expect(route.request().headers()["x-taskflow-account-id"]).toBe(user.id);
    if (route.request().method() === "PUT") {
      expect(route.request().postDataJSON()).toEqual({ apiKey: fixture });
      configured = true;
    }
    return route.fulfill({ json: { configured } });
  });
  await page.goto("/assistant?task=work-1");
  await message(page).fill("私有草稿，返回后继续");
  await page.getByRole("link", { name: "配置密钥" }).click();
  await expect(page.getByRole("link", { name: "返回原对话" })).toHaveAttribute("href", "/assistant?task=work-1");
  const input = page.getByLabel("DeepSeek API Key", { exact: true });
  await expect(input).toHaveAttribute("type", "password");
  await input.fill(" " + fixture + " ");
  await page.getByRole("button", { name: "显示输入的密钥" }).click();
  await expect(input).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "测试连接并保存" }).click();
  await expect(page).toHaveURL("/assistant?task=work-1");
  await expect(message(page)).toHaveValue("私有草稿，返回后继续");
  await expect(page.getByRole("button", { name: "发送", exact: true })).toBeEnabled();
  expect(prompts).toHaveLength(0);
  expect(
    await page.evaluate(
      (value) =>
        [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some((s) => s.includes(value)),
      fixture,
    ),
  ).toBe(false);
});

test("更换密钥验证失败保留已保存状态，确认删除后其他标签页保留原输入并提示配置", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "taskflow-session", value: "mock-session", url: baseURL! }]);
  const settings = await context.newPage();
  const cloud: TestCloud = { session: null, writes: 0 };
  const prompts = await mockAssistant(page, true, cloud);
  await mockAssistant(settings, true, cloud);
  let removed = 0;
  for (const tab of [page, settings]) {
    await tab.route("**/api/assistant-chat/deepseek-key", (route) => {
      if (route.request().method() === "PUT")
        return route.fulfill({ status: 422, json: { code: "key_invalid", message: "ignored" } });
      if (route.request().method() === "DELETE") removed++;
      return route.fulfill({ json: { configured: removed === 0 } });
    });
  }
  await page.goto("/assistant");
  await message(page).fill("别丢掉这段草稿");
  await settings.goto("/settings?section=assistant");
  await settings.getByLabel("新的 DeepSeek API Key").fill("invalid-fixture");
  await settings.getByRole("button", { name: "测试连接并保存" }).click();
  await expect(settings.getByRole("region", { name: "DeepSeek 密钥" }).getByRole("alert")).toContainText(
    "无效或已撤销",
  );
  await expect(settings.getByText("API Key 已保存")).toBeVisible();
  await settings.getByRole("button", { name: "删除 API Key" }).click();
  await expect(settings.getByRole("alertdialog")).toBeVisible();
  await settings.getByRole("button", { name: "取消", exact: true }).click();
  expect(removed).toBe(0);
  await settings.getByRole("button", { name: "删除 API Key" }).click();
  await settings.getByRole("button", { name: "确认删除" }).click();
  await expect(settings.getByText("已删除 API Key")).toBeVisible();
  await expect(settings.getByLabel("DeepSeek API Key", { exact: true })).toHaveValue("");
  await expect(page.getByRole("link", { name: "配置密钥" })).toBeVisible();
  await expect(message(page)).toHaveValue("别丢掉这段草稿");
  expect(removed).toBe(1);
  expect(prompts).toHaveLength(0);
  await settings.close();
});

test("另一设置页更换密钥后取消旧的删除确认，保留当前输入并同步删除状态", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "taskflow-session", value: "mock-session", url: baseURL! }]);
  const other = await context.newPage();
  let configured = true;
  const changes: string[] = [];
  for (const tab of [page, other]) {
    await mockAssistant(tab);
    await tab.route("**/api/assistant-chat/deepseek-key", (route) => {
      const method = route.request().method();
      if (method !== "GET") {
        changes.push(method);
        configured = method === "PUT";
      }
      return route.fulfill({ json: { configured } });
    });
    await tab.goto("/settings?section=assistant");
    await expect(tab.getByText("API Key 已保存")).toBeVisible();
  }
  const pending = page.getByLabel("新的 DeepSeek API Key");
  await pending.fill("draft-key-fixture");
  await page.getByRole("button", { name: "删除 API Key" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await other.getByLabel("新的 DeepSeek API Key").fill("other-key-fixture");
  await other.getByRole("button", { name: "测试连接并保存" }).click();
  await expect(other.getByText("已验证并保存")).toBeVisible();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(page.getByText(/其他页面已更新密钥设置/)).toBeVisible();
  await expect(pending).toHaveValue("draft-key-fixture");
  await expect(pending).toHaveAttribute("type", "password");
  expect(changes).toEqual(["PUT"]);
  await page.route(
    "**/api/assistant-chat/deepseek-key",
    (route) => route.fulfill({ status: 503, json: { code: "key_storage_unavailable" } }),
    { times: 1 },
  );
  await other.getByRole("button", { name: "删除 API Key" }).click();
  await other.getByRole("button", { name: "确认删除" }).click();
  await expect(other.getByText("已删除 API Key")).toBeVisible();
  await expect(page.getByRole("button", { name: "重新读取设置" })).toBeVisible();
  await expect(page.getByRole("button", { name: "删除 API Key" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "测试连接并保存" })).toBeDisabled();
  await page.getByRole("button", { name: "重新读取设置" }).click();
  await expect(page.getByText("尚未配置 API Key")).toBeVisible();
  await expect(page.getByLabel("DeepSeek API Key", { exact: true })).toHaveValue("draft-key-fixture");
  await expect(page.getByRole("button", { name: "删除 API Key" })).toHaveCount(0);
  expect(changes).toEqual(["PUT", "DELETE"]);
});

async function waitForSavedState(page: Page) {
  await page.waitForFunction((id) => {
    const value = localStorage.getItem("taskflow.assistant-chat.v1." + id);
    return value && JSON.parse(value).cloud?.pending !== true;
  }, user.id);
}

function draftCloud(): TestCloud {
  const fields = { title: "整理阅读笔记", description: "归类笔记", dueDate: "2026-12-29", priority: "medium" };
  return {
    writes: 0,
    session: {
      revision: "f55064e5-ea02-46a5-8d02-10365e9ee774",
      snapshot: {
        title: "阅读计划",
        messages: [
          { role: "user", id: "first", parts: [{ type: "text", text: "帮我整理阅读笔记" }] },
          {
            role: "assistant",
            id: "proposal",
            parts: [
              {
                type: "tool-propose_task_drafts",
                toolCallId: "draft-call",
                state: "output-available",
                input: { drafts: [fields] },
                output: { drafts: [{ ...fields, id: "ad55bc85-2780-4ec6-b140-796c7996e4c3" }] },
              },
            ],
          },
        ],
        drafts: {},
      },
    },
  };
}

for (const isolated of [false, true]) {
  test(`${isolated ? "独立存储切回" : "同账号标签页"}自动同步标题、草稿和回复，保留本页输入`, async ({
    page,
    browser,
  }) => {
    const cloud = draftCloud();
    const other = isolated ? await browser.newPage() : await page.context().newPage();
    const title = (tab: Page) => tab.getByRole("textbox", { name: "标题", exact: true });
    async function returnToPage() {
      if (!isolated) return;
      await page.bringToFront();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    }
    try {
      const local = await mockAssistant(page, true, cloud);
      await mockAssistant(other, true, cloud);
      await page.goto("/assistant");
      await expect(title(page)).toHaveValue("整理阅读笔记");
      await message(page).fill("只留在本页的输入");
      await other.goto(page.url());
      await expect(message(other)).toHaveValue("");
      await other.getByRole("button", { name: "历史对话" }).click();
      await other.getByRole("button", { name: "重命名「阅读计划」" }).click();
      await other.getByRole("textbox", { name: "对话标题" }).fill("本周阅读计划");
      await other.getByRole("button", { name: "保存标题" }).click();
      await other.keyboard.press("Escape");
      await expect(other.getByRole("dialog", { name: "历史对话" })).toBeHidden();
      await title(other).fill("按主题整理阅读笔记");
      await other.getByRole("combobox", { name: "优先级" }).selectOption("high");
      await expect(title(other)).toHaveValue("按主题整理阅读笔记");
      await waitForSavedState(other);
      await returnToPage();
      await expect(page.getByTitle("本周阅读计划")).toBeVisible();
      await expect(title(page)).toHaveValue("按主题整理阅读笔记");
      await expect(page.getByRole("combobox", { name: "优先级" })).toHaveValue("high");
      await expect(message(page)).toHaveValue("只留在本页的输入");
      await other.bringToFront();
      await message(other).fill("接下来做什么？");
      await message(other).press("Enter");
      await expect(other.getByText(/先确认时间/)).toBeVisible();
      await waitForSavedState(other);
      const writes = cloud.writes;
      await returnToPage();
      await expect(page.getByText(/先确认时间/)).toBeVisible();
      await expect(message(page)).toHaveValue("只留在本页的输入");
      await expect(title(page)).toHaveValue("按主题整理阅读笔记");
      await expect(page.getByText(/另一个标签页已更新|已暂停同步/)).toHaveCount(0);
      expect(cloud.writes).toBe(writes);
      expect(local).toHaveLength(0);
    } finally {
      await other.close();
    }
  });
}

test("切回早于云端写入时补查，离线编辑在恢复网络后自动保存", async ({ page }) => {
  const cloud = draftCloud();
  await mockAssistant(page, true, cloud);
  await page.goto("/assistant");
  const title = page.getByRole("textbox", { name: "标题", exact: true });
  await expect(title).toHaveValue("整理阅读笔记");
  const checked = page.waitForResponse((response) => response.url().includes("assistant-chat/session?revision="));
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await checked;
  cloud.session = { revision: crypto.randomUUID(), snapshot: { ...cloud.session?.snapshot, title: "稍后写入的计划" } };
  await expect(page.getByTitle("稍后写入的计划")).toBeVisible();
  await page.route("**/api/assistant-chat/session", (route) => route.abort("internetdisconnected"), { times: 1 });
  await title.fill("恢复网络后继续整理");
  await expect(page.getByText(/暂时无法同步/)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await waitForSavedState(page);
  await expect(page.getByText(/暂时无法同步/)).toHaveCount(0);
  expect(cloud.writes).toBe(1);
  expect(JSON.stringify(cloud.session?.snapshot)).toContain("恢复网络后继续整理");
});

test("同一份草稿发生并发冲突时保留本页编辑，明确确认后才载入云端版本", async ({ page, browser }) => {
  const cloud = draftCloud();
  const other = await browser.newPage();
  try {
    await mockAssistant(page, true, cloud);
    await mockAssistant(other, true, cloud);
    await page.goto("/assistant");
    const title = page.getByRole("textbox", { name: "标题", exact: true });
    await expect(title).toHaveValue("整理阅读笔记");
    await other.goto(page.url());
    // Hold the first request at the server while the second browser commits its edit.
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      "**/api/assistant-chat/session",
      async (route) => {
        await blocked;
        await route.fallback();
      },
      { times: 1 },
    );
    const writing = page.waitForRequest((request) => request.method() === "PUT" && request.url().endsWith("/session"));
    await title.fill("当前页的编辑");
    await writing;
    await other.getByRole("textbox", { name: "标题", exact: true }).fill("另一设备已同步的编辑");
    await waitForSavedState(other);
    release();
    await expect(page.getByText(/已暂停同步/)).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(title).toHaveValue("当前页的编辑");
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "载入云端版本" }).click();
    await expect(title).toHaveValue("另一设备已同步的编辑");
    await expect(page.getByText(/已暂停同步/)).toHaveCount(0);
    expect(cloud.writes).toBe(1);
  } finally {
    await other.close();
  }
});

test("另一页开启新对话时本页可查看新增历史，未发送输入继续属于原对话", async ({ page }) => {
  const cloud = draftCloud();
  const other = await page.context().newPage();
  await mockAssistant(page, true, cloud);
  await mockAssistant(other, true, cloud);
  await page.goto("/assistant");
  await expect(page.getByTitle("阅读计划")).toBeVisible();
  await message(page).fill("关于这份笔记，先保留我的想法");
  await other.goto(page.url());
  await other.getByRole("button", { name: "新对话" }).click();
  await message(other).fill("下周的设计评审");
  await message(other).press("Enter");
  await expect(other.getByText(/先确认时间/)).toBeVisible();
  await waitForSavedState(other);
  await page.getByRole("button", { name: "历史对话" }).click();
  await expect(page.getByRole("button", { name: /^下周的设计评审/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /阅读计划 当前对话/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(message(page)).toHaveValue("关于这份笔记，先保留我的想法");
  await expect(page.getByText(/已暂停同步/)).toHaveCount(0);
});

test("在设置页更新 Key 期间另一标签页换了对话，仍回到原对话且不会恢复先前的共享授权", async ({
  page,
  context,
  baseURL,
}) => {
  const cloud = draftCloud();
  await context.addCookies([{ name: "taskflow-session", value: "mock-session", url: baseURL! }]);
  const other = await context.newPage();
  const prompts = await mockAssistant(page, true, cloud);
  await mockAssistant(other, true, cloud);
  await page.goto("/assistant");
  await expect(page.getByTitle("阅读计划")).toBeVisible();
  await message(page).fill("留在阅读计划里的输入");
  await page.getByRole("button", { name: "关联任务" }).click();
  await page.getByRole("button", { name: /准备设计评审/ }).click();
  await page.getByRole("button", { name: "确认共享" }).click();
  await page.getByRole("link", { name: "AI 助手设置" }).click();
  await expect(page.getByLabel("新的 DeepSeek API Key")).toBeVisible();
  await other.goto("/assistant");
  await other.getByRole("button", { name: "新对话" }).click();
  await message(other).fill("另一个话题");
  await message(other).press("Enter");
  await expect(other.getByText(/先确认时间/)).toBeVisible();
  await waitForSavedState(other);
  await page.getByLabel("新的 DeepSeek API Key").fill("fixture-replacement");
  await page.getByRole("button", { name: "测试连接并保存" }).click();
  await expect(page).toHaveURL("/assistant");
  await expect(message(page)).toHaveValue("留在阅读计划里的输入");
  await expect(page.getByTitle("阅读计划")).toBeVisible();
  await expect(page.getByRole("button", { name: "取消关联" })).toHaveCount(0);
  await expect(other.getByTitle("另一个话题")).toBeVisible();
  expect(prompts).toHaveLength(0);
  await other.close();
});

test("从日历返回助手后恢复最新草稿和本页未发文字", async ({ page, browser }) => {
  const cloud = draftCloud();
  const other = await browser.newPage();
  try {
    await mockAssistant(page, true, cloud);
    await mockAssistant(other, true, cloud);
    await page.goto("/assistant");
    const title = page.getByRole("textbox", { name: "标题", exact: true });
    await expect(title).toHaveValue("整理阅读笔记");
    await message(page).fill("只在本页保留的提问");
    await other.goto(page.url());
    await page.getByRole("link", { name: "日历", exact: true }).click();
    await expect(page).toHaveURL(/\/calendar/);
    await other.getByRole("textbox", { name: "标题", exact: true }).fill("从日历返回时同步");
    await waitForSavedState(other);
    await page.goBack();
    await expect(page).toHaveURL(/\/assistant$/);
    await expect(title).toHaveValue("从日历返回时同步");
    await expect(message(page)).toHaveValue("只在本页保留的提问");
    expect(cloud.writes).toBe(1);
  } finally {
    await other.close();
  }
});

test("访客可先写需求，登录回到原任务后不自动发送", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto("/assistant?task=work-1");
  await page.getByRole("button", { name: "拆解目标" }).click();
  await expect(message(page)).toBeFocused();
  await expect(message(page)).toHaveValue(/任务草稿/);
  await message(page).fill("私有提问内容");
  await page.getByRole("button", { name: "登录后发送" }).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  const next = new URL(page.url()).searchParams.get("next")!;
  expect(next).toMatch(/^\/assistant\?task=work-1&resume=/);
  expect(next).not.toContain("私有提问内容");
  const prompts = await mockAssistant(page);
  await page.goto(next);
  await expect(message(page)).toHaveValue("私有提问内容");
  await expect(page).toHaveURL("/assistant?task=work-1");
  expect(prompts).toHaveLength(0);
});

for (const width of [1366, 390]) {
  test(`在 ${width}px 下切换对话、关联任务、恢复草稿与删除记录`, async ({ page }) => {
    const prompts = await mockAssistant(page);
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/assistant");
    const button = (name: string | RegExp) => page.getByRole("button", { name });
    await message(page).fill("写季度总结");
    await message(page).press("Enter");
    await expect(button("生成任务草稿")).toBeVisible();
    expect(prompts[0].includeTasks).toBe(false);
    expect(prompts[0].focusedTaskId).toBeUndefined();
    await message(page).fill("还没写完的想法");
    await waitForSavedState(page);
    await page.goto("/assistant?task=work-1");
    await expect(message(page)).toHaveValue("");
    await expect(button(/选择共享内容/)).toBeVisible();
    await button("关联任务").click();
    await page.getByLabel("共享任务概况").check();
    await page.getByLabel("共享演进摘要").check();
    await page.getByLabel("演进范围").selectOption("branch:first");
    await page.getByLabel("开始日期").fill("2026-12-28");
    await page.getByLabel("结束日期").fill("2026-12-21");
    await expect(button("确认共享")).toBeDisabled();
    await page.getByLabel("结束日期").fill("2026-12-29");
    await button("确认共享").click();
    await message(page).fill("整理文档分支的进展");
    await button(/^发送$/).click();
    await expect(button("生成任务草稿")).toBeVisible();
    expect(prompts[1].messages).toHaveLength(1);
    expect(prompts[1]).toMatchObject({
      focusedTaskId: task.id,
      focusedEvolutionTaskId: task.id,
      includeTasks: false,
      evolutionFilters: {
        scope: { type: "branch", branchId: "first" },
        fromDate: "2026-12-28",
        throughDate: "2026-12-29",
      },
    });
    await expect(page.getByRole("link", { name: /打开任务：准备设计评审/ })).toHaveAttribute("href", /tasks\/work-1/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await button("历史对话").click();
    await button(/重命名「写季度总结」/).click();
    await page.getByRole("textbox", { name: "对话标题" }).fill("季度复盘");
    await button("保存标题").click();
    await page.getByRole("searchbox", { name: "搜索对话" }).fill("季度复盘");
    await button(/季度复盘.*条消息/).click();
    await expect(message(page)).toHaveValue("还没写完的想法");
    await expect(button("取消关联")).toHaveCount(0);
    await button("历史对话").click();
    await button(/删除「整理文档分支的进展」/).click();
    await button("确认删除").click();
    await expect(button(/删除「整理文档分支的进展」/)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(button("历史对话")).toBeFocused();
    await waitForSavedState(page);
    await page.reload();
    await expect(message(page)).toHaveValue("还没写完的想法");
  });
}

test("切换三组快捷提问时保留手写内容，不发送消息或自动关联任务", async ({ page }) => {
  const prompts = await mockAssistant(page);
  await page.goto("/assistant");
  const field = message(page);
  const suggestions = page.getByRole("region", { name: "快捷提问" });
  const next = suggestions.getByRole("button", { name: "换一组" });
  await field.fill("只安排上午的工作");
  await suggestions.getByRole("button", { name: /安排今天/ }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(/安排今天.*\n只安排上午的工作$/);
  await next.click();
  await suggestions.getByRole("button", { name: /准备会议/ }).click();
  await expect(field).toHaveValue(/^请帮我拟一份.*\n只安排上午的工作$/);
  await next.click();
  await suggestions.getByRole("button", { name: /专注 25 分钟/ }).click();
  await expect(field).toHaveValue(/^我有 25 分钟.*\n只安排上午的工作$/);
  await next.click();
  await expect(suggestions.getByRole("button", { name: /安排今天/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "取消关联" })).toHaveCount(0);
  expect(prompts).toHaveLength(0);
});

test("首屏只列出最近对话，可从手机继续最新话题且保留当前草稿", async ({ page }) => {
  const prompts = await mockAssistant(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/assistant");
  const recent = page.getByRole("region", { name: "最近对话" });
  const actions = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(recent).toHaveCount(0);
  for (const question of ["安排读书时间", "制定下周计划", "复盘周会"]) {
    await message(page).fill(question);
    await message(page).press("Enter");
    await expect(actions("生成任务草稿")).toBeVisible();
    await expect(recent).toHaveCount(0);
    await actions("新对话").click();
  }
  await expect(recent.getByText("安排读书时间")).toHaveCount(0);
  await expect(recent.getByText("制定下周计划")).toBeInViewport();
  await expect(recent.getByText("复盘周会")).toBeInViewport();
  await actions("查看全部").click();
  await expect(page.getByRole("dialog").getByText("安排读书时间")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(recent.getByText("制定下周计划")).toBeHidden();
  await expect(recent.getByText("复盘周会")).toBeInViewport();
  await message(page).fill("暂时留在这里");
  await recent.getByRole("button", { name: /复盘周会/ }).click();
  await expect(actions("生成任务草稿")).toBeVisible();
  await expect(message(page)).toHaveValue("");
  await actions("历史对话").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /未发送的草稿.*条消息/ })
    .click();
  await expect(message(page)).toHaveValue("暂时留在这里");
  expect(prompts).toHaveLength(3);
  await waitForSavedState(page);
});

test("停止尚未回复的请求时恢复输入，刷新后不重复显示", async ({ page }) => {
  await mockAssistant(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/api/assistant-chat",
    async (route) => {
      await pending;
      await route.abort("aborted");
    },
    { times: 1 },
  );
  await page.goto("/assistant");
  await message(page).fill("准备会议纪要");
  const sent = page.waitForRequest("**/api/assistant-chat");
  await message(page).press("Enter");
  await sent;
  try {
    await expect(page.getByRole("button", { name: "新对话" })).toBeDisabled();
    await page.getByRole("button", { name: "停止生成" }).click();
  } finally {
    release();
  }
  await expect(message(page)).toHaveValue("准备会议纪要");
  await waitForSavedState(page);
  await page.reload();
  await expect(message(page)).toHaveValue("准备会议纪要");
  await expect(page.getByRole("heading", { name: "今天想从哪件事开始？" })).toBeVisible();
});

test("密钥未配置时保留输入，回车不会请求模型", async ({ page }) => {
  const prompts = await mockAssistant(page, false);
  await page.goto("/assistant?task=work-1");
  await message(page).fill("准备汇报");
  await message(page).press("Enter");
  await expect(message(page)).toHaveValue("准备汇报");
  await expect(page.getByRole("link", { name: "配置密钥" })).toHaveAttribute(
    "href",
    /assistantReturn=%2Fassistant%3Ftask%3Dwork-1/,
  );
  expect(prompts).toHaveLength(0);
});
