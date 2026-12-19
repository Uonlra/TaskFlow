import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect as baseExpect } from "@playwright/test";

// Exercises the packaged renderer, IPC, encrypted DB and production replay code.
// Only the cloud is simulated. No real credentials or production writes are used.
const executable = path.resolve(process.argv[2] ?? "dist/electron/win-unpacked/TaskFlow.exe");
const profile = path.resolve(`dist/electron/sync-smoke-${Date.now()}`);
await mkdir(profile, { recursive: true });
const expect = baseExpect.configure({ timeout: 15_000 });
const clouds = new Map();
let signedIn = null;
let offline = false;
let failSync = false;
let syncRequests = 0;
let serverTime = Date.now();
const tick = () => new Date(++serverTime).toISOString();
const pulls = [];
const retryRequests = [];
const unexpected = [];
const account = (id) => ({
  user: { id, email: `${id}@example.invalid`, name: id, emailVerified: true },
  profile: { id, email: `${id}@example.invalid`, fullName: id },
  session: { expire: "2099-01-01T00:00:00.000Z" },
});
const cloud = () => {
  if (!clouds.has(signedIn)) clouds.set(signedIn, new Map());
  return clouds.get(signedIn);
};

async function mockCloud(route) {
  const request = route.request();
  const url = new URL(request.url());
  if (offline) return route.abort("internetdisconnected");
  const reply = (body, status = 200) => route.fulfill({ status, json: body });
  if (!["https://www.uta4k.top", "http://127.0.0.1:3000"].includes(url.origin)) {
    unexpected.push(url.origin);
    return route.abort();
  }
  if (url.pathname === "/api/auth/lookup") return reply({ status: "registered" });
  if (url.pathname === "/api/auth/login") {
    signedIn = request.postDataJSON().email.split("@")[0];
    return reply(account(signedIn));
  }
  if (url.pathname === "/api/auth/me") return reply(signedIn ? account(signedIn) : {}, signedIn ? 200 : 401);
  if (url.pathname === "/api/auth/logout") {
    signedIn = null;
    return reply({});
  }
  if (url.pathname.endsWith("/sync-state")) {
    const task = cloud().get(url.pathname.split("/").at(-2));
    return task ? reply({ accountId: signedIn, task }) : reply({}, 404);
  }
  if (url.pathname === "/api/tasks/sync") {
    syncRequests++;
    if (failSync) return reply({ message: "模拟服务暂不可用" }, 503);
    if (!signedIn) return reply({}, 401);
    if (request.method() === "GET") {
      const retryTask = url.searchParams.get("retryTask");
      if (retryTask) {
        retryRequests.push(retryTask);
        const task = cloud().get(retryTask);
        return reply({
          accountId: signedIn,
          retryTask,
          ...(task?.title.trim()
            ? { task }
            : { issue: { taskId: retryTask, reason: task ? "invalid" : "unavailable" } }),
        });
      }
      assert.equal(url.searchParams.get("delta"), "1");
      const since = url.searchParams.get("since");
      pulls.push(since);
      const all = [...cloud().values()];
      const changed = all.filter((task) => !since || task.updatedAt >= since);
      const issues = changed
        .filter((task) => !task.title.trim())
        .map((task) => ({ taskId: task.id, reason: "invalid" }));
      return reply({
        accountId: signedIn,
        tasks: changed.filter((task) => task.title.trim()),
        issues,
        watermark:
          all
            .map((task) => task.updatedAt)
            .sort()
            .at(-1) ?? null,
        nextCursor: null,
      });
    }
    const results = request.postDataJSON().operations.map((operation) => {
      assert.equal(operation.accountId, signedIn, "不应发送其他账户的队列");
      assert.ok(["checkedUpsert", "checkedDelete"].includes(operation.operation));
      const previous = cloud().get(operation.taskId);
      if (previous && previous.updatedAt !== operation.baseUpdatedAt)
        return { operationId: operation.operationId, taskId: operation.taskId, status: "stale", task: previous };
      const task = { ...operation.payload, updatedAt: tick() };
      cloud().set(task.id, task);
      return {
        operationId: operation.operationId,
        taskId: task.id,
        status: task.deletedAt ? "deleted" : "applied",
        task,
      };
    });
    return reply({ results });
  }
  if (url.pathname === "/api/tasks") return reply({ tasks: [...cloud().values()].filter((task) => !task.deletedAt) });
  unexpected.push(`${request.method()} ${url.pathname}`);
  return route.abort();
}

async function launch() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  const child = spawn(
    executable,
    [
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${port}`,
      // Fail closed even before Playwright installs interception on a new process.
      "--proxy-server=http://127.0.0.1:1",
      "--proxy-bypass-list=127.0.0.1;localhost",
    ],
    {
      windowsHide: true,
      stdio: "ignore",
      env: {
        ...process.env,
        TASKFLOW_DISABLE_UPDATE_CHECK: "1",
        ELECTRON_START_URL: "app://taskflow/tasks/",
        TASKFLOW_WEB_URL: "app://taskflow/tasks/",
      },
    },
  );
  let spawnError;
  child.on("error", (error) => {
    spawnError = error;
  });
  let browser;
  try {
    for (let i = 0; i < 160; i++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`桌面进程提前退出：${child.exitCode}`);
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        break;
      } catch {
        await delay(250);
      }
    }
    assert.ok(browser, "无法连接桌面进程");
    const context = browser.contexts()[0];
    await context.route(/^https?:\/\//, mockCloud);
    for (let i = 0; i < 160 && !context.pages().length; i++) await delay(250);
    const page = context.pages().find((page) => !page.url().includes("assistant-bubble")) ?? context.pages()[0];
    assert.ok(page, "桌面窗口未打开");
    page.setDefaultTimeout(15_000);
    await page.waitForURL((url) => url.protocol === "app:" && url.hostname === "taskflow", {
      waitUntil: "domcontentloaded",
    });
    return { child, browser, context, page };
  } catch (error) {
    child.kill();
    await browser?.close();
    throw error;
  }
}

async function close(app) {
  if (!app) return;
  const cdp = await app.browser.newBrowserCDPSession();
  void cdp.send("Browser.close").catch(() => undefined);
  for (let i = 0; i < 40 && app.child.exitCode === null && app.child.signalCode === null; i++) await delay(250);
  if (app.child.exitCode === null && app.child.signalCode === null) {
    app.child.kill();
    throw new Error("桌面进程未正常退出");
  }
  await Promise.race([app.browser.close().catch(() => undefined), delay(1000)]);
}

let app;
const bridge = (operation, args) =>
  app.page.evaluate(
    async ({ operation, args }) => {
      const [group, method] = operation.split(".");
      return window.taskflowDesktop[group][method](args);
    },
    { operation, args },
  );
const queue = (id) => bridge("syncQueue.list", { accountId: id });
const readSession = () =>
  bridge("auth.get").catch((error) => {
    // Login and logout replace the document while the encrypted session is being checked.
    if (error.message.includes("Execution context was destroyed")) return undefined;
    throw error;
  });
const button = (name) => app.page.getByRole("button", { name, exact: true });
const replay = async () => {
  const before = syncRequests;
  const sync = app.page
    .getByRole("banner", { name: "应用标题栏" })
    .getByRole("button", { name: "立即同步", exact: true });
  await sync.click();
  await expect.poll(() => syncRequests).toBeGreaterThan(before);
  await expect(sync).toBeEnabled();
};
async function checkNoAutomaticSync() {
  const before = syncRequests;
  await app.page.evaluate(() => window.dispatchEvent(new Event("online")));
  await delay(350);
  assert.equal(syncRequests, before, "联网不能自动同步");
}
async function login(id) {
  await app.page.goto("app://taskflow/login/?next=%2Fsettings");
  await app.page.getByRole("textbox", { name: "邮箱", exact: true }).fill(`${id}@example.invalid`);
  await app.page.getByLabel("密码", { exact: true }).fill("Smoke-test-123!");
  await app.page.getByRole("button", { name: "登录", exact: true }).click();
  await app.page.waitForURL((url) => !url.pathname.startsWith("/login"), { waitUntil: "domcontentloaded" });
  await expect.poll(async () => (await readSession())?.user?.id).toBe(id);
  await app.page.goto("app://taskflow/settings/?section=data");
  await expect(app.page.getByRole("button", { name: /连接云端账户|切换并连接当前账户/ })).toBeVisible();
}

try {
  app = await launch();
  await expect.poll(() => bridge("workspace.get")).toEqual({ accountId: "local:device", syncEnabled: false });
  const task = await bridge("localTasks.create", {
    accountId: "local:device",
    task: {
      title: "同步验收专用任务",
      description: "本地创建",
      status: "todo",
      priority: "medium",
      tags: "验收",
      dueDate: "",
    },
  });
  await login("smoke-a");
  assert.equal(syncRequests, 0, "登录本身不能触发上传");
  assert.equal((await queue("local:device")).length, 0);
  await button("连接云端账户").click();
  await expect(button("断开云端连接")).toBeVisible();
  await checkNoAutomaticSync();
  assert.equal(syncRequests, 0, "连接不应自动上传或拉取");
  await replay();
  await expect.poll(() => cloud().has(task.id)).toBe(true);
  await expect.poll(async () => (await queue("smoke-a")).length).toBe(0);

  failSync = true;
  await bridge("localTasks.updateStatus", { accountId: "smoke-a", taskId: task.id, status: "done" });
  await replay();
  await expect.poll(async () => (await queue("smoke-a"))[0]?.attempts ?? 0).toBeGreaterThan(0);
  assert.equal(cloud().get(task.id).status, "todo", "失败不能悄悄修改云端");
  const pending = (await queue("smoke-a"))[0].operationId;
  await close(app);
  app = null;
  offline = true;
  app = await launch();
  await expect.poll(async () => (await queue("smoke-a"))[0]?.operationId).toBe(pending);
  assert.equal((await bridge("auth.get")).user.id, "smoke-a", "离线重启应恢复加密会话");
  assert.equal((await bridge("localTasks.get", { accountId: "smoke-a", taskId: task.id })).status, "done");
  offline = false;
  failSync = false;
  await checkNoAutomaticSync();
  await replay();
  await expect.poll(async () => (await queue("smoke-a")).length).toBe(0);
  assert.equal(cloud().get(task.id).status, "done");

  // Verify pull through the actual repository instead of inserting into SQLite.
  assert.equal(pulls[0], null);
  assert.ok(pulls[1], "离线重启后必须沿用本机增量进度");
  const remote = { ...task, id: "remote-only-smoke", title: "云端下载验收任务", updatedAt: tick() };
  const unreadable = {
    ...remote,
    id: "bad-title-smoke",
    title: "   ",
    updatedAt: cloud().get(task.id).updatedAt,
  };
  cloud().set(unreadable.id, unreadable);
  cloud().set(remote.id, remote);
  await replay();
  await expect
    .poll(() => bridge("localTasks.get", { accountId: "smoke-a", taskId: remote.id }))
    .toMatchObject({ title: remote.title });
  await app.page.goto("app://taskflow/settings/?section=data");
  await expect(app.page.getByText("1 条云端记录待修复")).toBeVisible();
  await app.page.getByText("1 条云端记录待修复").click();
  await expect(app.page.getByText(unreadable.id, { exact: true })).toBeVisible();
  assert.equal(await bridge("localTasks.get", { accountId: "smoke-a", taskId: unreadable.id }), null);
  await close(app);
  app = null;
  app = await launch();
  await app.page.goto("app://taskflow/settings/?section=data");
  await expect(app.page.getByText("1 条云端记录待修复")).toBeVisible();
  cloud().set(unreadable.id, { ...unreadable, title: "已修复标题" });
  await replay();
  await expect(app.page.getByText("1 条云端记录待修复")).toHaveCount(0);
  assert.ok(retryRequests.includes(unreadable.id), "修复的旧记录应该按 ID 重读");
  assert.equal((await bridge("localTasks.get", { accountId: "smoke-a", taskId: unreadable.id })).title, "已修复标题");
  await button("断开云端连接").click();
  await expect.poll(() => bridge("workspace.get")).toMatchObject({ syncEnabled: false });
  await bridge("localTasks.updateStatus", { accountId: "smoke-a", taskId: task.id, status: "todo" });
  await checkNoAutomaticSync();
  assert.equal((await queue("smoke-a")).length, 1);
  await button("连接云端账户").click();
  await expect(button("断开云端连接")).toBeVisible();
  await replay();
  await expect.poll(async () => (await queue("smoke-a")).length).toBe(0);

  // Same-field divergence is recoverable after a restart, including via Settings history.
  const accountId = "smoke-a";
  await bridge("localTasks.update", { accountId, taskId: task.id, task: { ...task, description: "桌面离线记录" } });
  cloud().set(task.id, { ...cloud().get(task.id), description: "网页记录", updatedAt: tick() });
  await replay();
  await expect.poll(async () => (await bridge("syncQueue.conflicts", { accountId })).length).toBe(1);
  await close(app);
  app = null;
  app = await launch();
  await app.page.goto("app://taskflow/settings/?section=data");
  await app.page.getByRole("button", { name: /同步待处理/ }).click();
  const dialog = app.page.getByRole("dialog");
  await expect(dialog).toContainText("桌面离线记录");
  await expect(dialog).toContainText("网页记录");
  await button("采用本地版本").click();
  await button("确认采用本地版本").click();
  await expect(dialog).not.toBeVisible();
  assert.equal(cloud().get(task.id).description, "网页记录", "选择版本本身不上传");
  await replay();
  assert.equal(cloud().get(task.id).description, "桌面离线记录");
  await button("查看同步冲突历史").click();
  await app.page.locator("summary").filter({ hasText: "云端 · 同步验收专用任务" }).click();
  await button("恢复为副本").click();
  await expect
    .poll(async () =>
      (await bridge("localTasks.list", { accountId })).some(
        (row) => row.id !== task.id && row.description === "网页记录",
      ),
    )
    .toBe(true);
  await bridge("localTasks.delete", { accountId: "smoke-a", taskId: task.id });
  await replay();
  await expect.poll(() => Boolean(cloud().get(task.id)?.deletedAt)).toBe(true);
  await expect.poll(async () => (await queue("smoke-a")).length).toBe(0);
  await app.page.getByRole("button", { name: "打开账号菜单", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "退出登录", exact: true }).click();
  await expect.poll(readSession).toBeNull();
  assert.ok(await bridge("localTasks.get", { accountId: "smoke-a", taskId: remote.id }), "退出应保留本地任务");
  await login("smoke-b");
  await button("切换并连接当前账户").click();
  await expect.poll(() => bridge("workspace.get")).toEqual({ accountId: "smoke-b", syncEnabled: true });
  assert.deepEqual(await bridge("localTasks.list", { accountId: "smoke-b" }), []);
  assert.deepEqual(await bridge("syncQueue.history", { accountId: "smoke-b" }), []);
  assert.equal(await bridge("syncQueue.checkpoint", { accountId: "smoke-b" }), null);
  assert.equal(cloud().size, 0, "不能向新账户上传原账户任务");
  await app.page.getByRole("button", { name: "打开账号菜单", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "退出登录", exact: true }).click();
  await expect.poll(readSession).toBeNull();
  await login("smoke-a");
  await button("切换并连接当前账户").click();
  await expect.poll(() => bridge("workspace.get")).toEqual({ accountId: "smoke-a", syncEnabled: true });
  assert.ok(await bridge("localTasks.get", { accountId: "smoke-a", taskId: remote.id }), "连接原账户应恢复原工作区");
  assert.deepEqual(unexpected, [], "出现未模拟的网络请求");
  console.log(
    `PASS: 登录和连接不上传、手动重试、离线重启、增量下载、异常隔离和重读、断开和重连、冲突恢复、历史副本、删除和账户隔离。模拟云接口，隔离目录 ${profile}`,
  );
} catch (error) {
  if (app) {
    console.error(app.page.url(), { syncRequests, unexpected });
    console.error(
      await app.page
        .locator("body")
        .innerText({ timeout: 1500 })
        .catch(() => ""),
    );
  }
  throw error;
} finally {
  await close(app);
}
