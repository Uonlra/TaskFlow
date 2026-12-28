import { expect, test, type Page } from "@playwright/test";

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
      return route.fulfill({
        contentType: "text/event-stream",
        headers: { "x-vercel-ai-ui-message-stream": "v1" },
        body: chunks.map((chunk) => "data: " + JSON.stringify(chunk) + "\n\n").join("") + "data: [DONE]\n\n",
      });
    }
    return route.fulfill({ json: { tasks: [], total: 0, hasNext: false, conflicts: [] } });
  });
  return prompts;
}

function message(page: Page) {
  return page.getByRole("textbox", { name: "消息", exact: true });
}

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
