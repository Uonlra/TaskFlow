import assert from "node:assert/strict";
import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { _electron, expect as baseExpect } from "@playwright/test";

assert.equal(process.platform, "win32");
await access("desktop-web/out/desktop-assistant/index.html");
const expect = baseExpect.configure({ timeout: 20_000 });
const root = path.resolve(`dist/assistant-smoke-${Date.now()}`);
const profile = path.join(root, "profile");
await mkdir(profile, { recursive: true });
const report = { passed: false, checks: [] };
let application;

async function findPage(pattern) {
  const find = () => application.windows().find((page) => pattern.test(new URL(page.url()).pathname));
  await expect.poll(() => Boolean(find())).toBe(true);
  return find();
}

function clickTray(id) {
  return application.evaluate((_electron, id) => globalThis.assistantSmokeTray.getMenuItemById(id).click(), id);
}

try {
  const env = {
    ...process.env,
    TASKFLOW_ASSISTANT_TEST_PROFILE: profile,
    TASKFLOW_DISABLE_UPDATE_CHECK: "1",
    ELECTRON_START_URL: "app://taskflow/tasks/",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  application = await _electron.launch({
    executablePath: process.env.TASKFLOW_CONTROLS_ELECTRON_EXE,
    args: [path.resolve("scripts/fixtures/desktop-assistant-test-main.cjs")],
    env,
  });
  const main = await findPage(/^\/tasks\/?$/);
  const mainWindow = await application.browserWindow(main);
  assert.equal(await application.evaluate(({ app }) => app.getPath("userData")), profile);
  const workspace = await main.evaluate(() => window.taskflowDesktop.workspace.get());
  assert.equal(workspace.accountId, "local:device");
  assert.equal(workspace.syncEnabled, false);
  const listTasks = () => main.evaluate((workspace) => window.taskflowDesktop.localTasks.list(workspace), workspace);
  assert.deepEqual(await listTasks(), []);
  const bubble = await findPage(/\/assistant-bubble\.html$/);
  const bubbleWindow = await application.browserWindow(bubble);
  const launcher = bubble.getByRole("button", { name: "打开任务助手" });
  await expect(launcher).toBeVisible();
  await expect.poll(() => bubbleWindow.evaluate((w) => w.isAlwaysOnTop() && w.isVisible())).toBe(true);
  await bubble.screenshot({ path: path.join(root, "bubble.png"), omitBackground: true });
  await expect.poll(() => application.evaluate(() => Boolean(globalThis.assistantSmokeTray))).toBe(true);
  await clickTray("desktop-assistant-bubble");
  await expect.poll(() => bubbleWindow.evaluate((w) => w.isVisible())).toBe(false);
  await clickTray("desktop-assistant-bubble");
  await expect.poll(() => bubbleWindow.evaluate((w) => w.isVisible())).toBe(true);
  report.checks.push("Tray toggles the independent always-on-top bubble");

  await mainWindow.evaluate((w) => w.minimize());
  await expect.poll(() => mainWindow.evaluate((w) => w.isMinimized())).toBe(true);
  await launcher.click();
  const panel = await findPage(/^\/desktop-assistant\/?$/);
  const panelWindow = await application.browserWindow(panel);
  const title = panel.getByLabel("任务标题", { exact: true });
  await expect(title).toBeVisible();
  assert.equal(await mainWindow.evaluate((w) => w.isMinimized()), true);
  const taskTitle = "整理下周的演示清单";
  await title.fill(taskTitle);
  await panel.getByRole("button", { name: "收起 AI 助手" }).click();
  await expect.poll(() => panelWindow.evaluate((w) => w.isVisible())).toBe(false);
  await clickTray("hide");
  await expect.poll(() => mainWindow.evaluate((w) => w.isVisible())).toBe(false);
  const before = await bubbleWindow.evaluate((w) => w.getBounds());
  const box = await launcher.boundingBox();
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  await bubble.mouse.move(centerX, centerY);
  await bubble.mouse.down();
  await bubble.mouse.move(centerX - 18, centerY - 12);
  await bubble.mouse.up();
  await expect.poll(() => bubbleWindow.evaluate((w) => w.getBounds())).not.toEqual(before);
  const after = await bubbleWindow.evaluate((w) => w.getBounds());
  report.displays = await application.evaluate(({ screen }) =>
    screen.getAllDisplays().map((display) => display.workArea),
  );
  assert.ok(
    report.displays.some(
      (area) =>
        after.x >= area.x &&
        after.y >= area.y &&
        after.x + after.width <= area.x + area.width &&
        after.y + after.height <= area.y + area.height,
    ),
  );
  assert.equal(await panelWindow.evaluate((w) => w.isVisible()), false);
  report.checks.push("Dragging moves the bubble within a display work area without opening the panel");

  await launcher.focus();
  await launcher.press("Enter");
  await expect.poll(() => panelWindow.evaluate((w) => w.isVisible())).toBe(true);
  assert.equal(await mainWindow.evaluate((w) => w.isVisible()), false);
  await expect(title).toHaveValue(taskTitle);
  await panel.getByLabel("任务描述", { exact: true }).fill("列出周会要演示的功能和需要确认的问题。");
  await panel.getByRole("combobox", { name: /优先级/ }).selectOption("high");
  await panel.screenshot({ path: path.join(root, "assistant.png") });
  assert.deepEqual(await listTasks(), []);
  await panel.getByRole("button", { name: "确认创建" }).dblclick();
  const detail = panel.getByRole("button", { name: "查看任务" });
  await expect(detail).toBeVisible();
  const saved = await listTasks();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].title, taskTitle);
  assert.equal(saved[0].priority, "high");
  report.checks.push("Draft survives collapse while main is minimized or hidden; confirmation writes one offline task");
  await detail.click();
  await expect.poll(() => mainWindow.evaluate((w) => w.isVisible() && !w.isMinimized())).toBe(true);
  await expect.poll(() => new URL(main.url()).pathname.replace(/\/$/, "")).toBe(`/tasks/${saved[0].id}`);
  await expect(main.getByText(taskTitle, { exact: true }).first()).toBeVisible();
  await main.screenshot({ path: path.join(root, "task.png") });
  report.checks.push("Open task restores main window directly into the saved task detail");
  await main.goto("app://taskflow/tasks/");
  await clickTray("hide");
  await launcher.click();
  await panel.getByRole("button", { name: "搜索任务", exact: true }).click();
  const searchField = panel.getByRole("searchbox", { name: "关键词" });
  await searchField.fill("帮我找周会相关的任务");
  await panel.getByRole("button", { name: "搜索", exact: true }).click();
  const match = panel.getByRole("button", { name: taskTitle, exact: true });
  await expect(match).toBeVisible();
  assert.equal(await mainWindow.evaluate((w) => w.isVisible()), false);
  await panel.screenshot({ path: path.join(root, "search.png") });
  await match.click();
  await expect.poll(() => mainWindow.evaluate((w) => w.isVisible())).toBe(true);
  await expect.poll(() => new URL(main.url()).pathname.replace(/\/$/, "")).toBe(`/tasks/${saved[0].id}`);
  await expect(main.getByText(taskTitle, { exact: true }).first()).toBeVisible();
  assert.deepEqual(await listTasks(), saved);
  report.checks.push(
    "Offline search finds a task by its description, opens the matching detail and leaves SQLite tasks unchanged",
  );
  const closed = application.waitForEvent("close", { timeout: 10_000 });
  await clickTray("quit").catch(() => undefined);
  await closed;
  application = null;
  report.checks.push("Tray quit closes the application");
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  process.exitCode = 1;
} finally {
  await application?.close().catch(() => undefined);
  await writeFile(path.join(root, "report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(root, report);
}
