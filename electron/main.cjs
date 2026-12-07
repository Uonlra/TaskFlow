const {
  app,
  BrowserWindow,
  net,
  protocol,
  shell,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  screen,
  ipcMain,
  dialog,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const { closeDatabase, initializeDatabase } = require("./database.cjs");
const { registerIpcHandlers } = require("./ipc.cjs");
const { createUpdateController } = require("./updater.cjs");
const { createTrayController } = require("./tray.cjs");
const { createDesktopControls } = require("./desktop-controls.cjs");
const { createAssistantBubble } = require("./assistant-bubble.cjs");
const { createAssistantPanel } = require("./assistant-panel.cjs");
const { saveAssistantTask, searchAssistantTasks } = require("./assistant-task.cjs");
const { getStoredAuth } = require("./auth.cjs");
const { getDatabase } = require("./database.cjs");
const { getWorkspace } = require("./workspace.cjs");
const { createLocalTask, getLocalTask } = require("./local-tasks.cjs");

const DEV_URL = "http://127.0.0.1:3000";
const PRODUCTION_URL = "https://www.uta4k.top/";
const LOCAL_APP_URL = "app://taskflow/";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

let mainWindow;
let desktopTray;
let desktopControls;
let assistantPanel;
let assistantBubble;

function initializeDesktopAssistant() {
  const startUrl = getConfiguredStartUrl();
  assistantPanel = createAssistantPanel({
    app,
    BrowserWindow,
    ipcMain,
    screen,
    startUrl,
    getContext: async () => {
      const workspace = getWorkspace(getDatabase());
      if (!workspace.syncEnabled) return workspace;
      const auth = await getStoredAuth().catch(() => null);
      const current = getWorkspace(getDatabase());
      return { accountId: current.accountId, syncEnabled: current.syncEnabled && auth?.user?.id === current.accountId };
    },
    searchTasks: (input) => searchAssistantTasks(getDatabase(), input),
    saveTask: (input) => {
      const result = saveAssistantTask(getDatabase(), input);
      if (result.id) mainWindow?.webContents.send("taskflow:tasks:changed", { accountId: input.accountId });
      return result;
    },
    openTask: async ({ accountId, taskId }) => {
      const database = getDatabase();
      if (getWorkspace(database).accountId !== accountId || !getLocalTask(database, accountId, taskId))
        throw new Error("当前工作区无法查看这条任务。");
      const window = mainWindow;
      if (!window || window.isDestroyed()) throw new Error("主窗口暂时不可用。");
      await window.loadURL(new URL("/tasks/" + encodeURIComponent(taskId) + "/", startUrl).href);
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      assistantPanel.hide();
    },
    onLoadError: () =>
      void dialog.showMessageBox({
        type: "warning",
        title: "AI 任务助手",
        message: "助手暂时无法打开，请稍后再次点击气泡重试。",
      }),
  });
  assistantBubble = createAssistantBubble({
    app,
    BrowserWindow,
    screen,
    ipcMain,
    onOpen: assistantPanel.show,
    onHide: assistantPanel.hide,
    onDragStart: assistantPanel.hide,
    onVisibilityChange: (visible) => desktopTray?.setAssistantVisible(visible),
  });
}

function secureQuickWindow(window) {
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (url !== new URL("/quick-create/", getConfiguredStartUrl()).toString()) event.preventDefault();
  });
}

function getConfiguredStartUrl() {
  const configuredUrl = process.env.ELECTRON_START_URL || process.env.TASKFLOW_WEB_URL;

  if (configuredUrl) {
    return configuredUrl;
  }

  if (!app.isPackaged) {
    return DEV_URL;
  }

  return fs.existsSync(getDesktopWebRoot()) ? LOCAL_APP_URL : PRODUCTION_URL;
}

function isAllowedNavigation(targetUrl, startUrl) {
  try {
    const target = new URL(targetUrl);
    const start = new URL(startUrl);

    const supportedProtocol = target.protocol === "http:" || target.protocol === "https:" || target.protocol === "app:";
    return supportedProtocol && target.protocol === start.protocol && target.host === start.host;
  } catch {
    return false;
  }
}

function getDesktopWebRoot() {
  return path.join(__dirname, "..", "desktop-web", "out");
}

async function registerLocalAppProtocol() {
  await protocol.handle("app", async (request) => {
    let requestedPath;
    try {
      const requestUrl = new URL(request.url);
      requestedPath = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, "");
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    const root = path.resolve(getDesktopWebRoot());
    const routePath = requestedPath || "index.html";
    const candidate = resolveStaticPath(root, routePath);
    const fallback = candidate ?? path.join(root, "404.html");

    if (!fs.existsSync(fallback)) {
      return new Response("Not Found", { status: 404 });
    }

    return net.fetch(pathToFileURL(fallback).toString());
  });
}

function resolveStaticPath(root, routePath) {
  const normalized = routePath.replaceAll("/", path.sep);
  const direct = path.resolve(root, normalized);
  if (!isWithin(root, direct)) return null;
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct;

  const route = path.extname(direct) ? direct : path.join(direct, "index.html");
  if (isWithin(root, route) && fs.existsSync(route) && fs.statSync(route).isFile()) return route;

  // Static export contains one placeholder for the dynamic task route. The
  // client reads the actual pathname and then loads that task from SQLite.
  if (routePath.startsWith("tasks/") && !routePath.startsWith("tasks/__task__")) {
    const dynamicFallback = path.join(root, "tasks", "__task__", "index.html");
    if (fs.existsSync(dynamicFallback)) return dynamicFallback;
  }

  return null;
}

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (relative && !relative.startsWith("..") && !path.isAbsolute(relative));
}

function buildStatusPage(title, message) {
  return `<!doctype html>
    <html lang="zh-CN">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>TaskFlow 桌面端</title>
        <style>
          :root { color-scheme: light; font-family: system-ui, sans-serif; }
          body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f5f7fb; color: #18212f; }
          main { max-width: 560px; padding: 32px; margin: 24px; border-radius: 16px; background: white; box-shadow: 0 12px 40px rgb(24 33 47 / 10%); }
          code { padding: 2px 6px; border-radius: 4px; background: #eef1f6; }
        </style>
      </head>
      <body>
        <main>
          <h1>${title}</h1>
          <p>${message}</p>
        </main>
      </body>
    </html>`;
}

async function createMainWindow() {
  const startUrl = getConfiguredStartUrl();

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    show: false,
    ...(process.platform === "win32"
      ? { titleBarStyle: "hidden", titleBarOverlay: { color: "#ffffff", symbolColor: "#171a20", height: 40 } }
      : {}),
    backgroundColor: "#f5f7fb",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.setMenu(null);
  mainWindow.on("close", () => app.quit());

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if (target.protocol === "http:" || target.protocol === "https:") {
        void shell.openExternal(target.toString());
      }
    } catch {
      // Ignore malformed or unsupported URLs.
    }

    return { action: "deny" };
  });

  if (startUrl) {
    mainWindow.webContents.on("will-navigate", (event, url) => {
      if (!isAllowedNavigation(url, startUrl)) {
        event.preventDefault();
      }
    });

    try {
      await mainWindow.loadURL(startUrl);
    } catch {
      await mainWindow.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(
          buildStatusPage("TaskFlow 桌面端", "暂时无法连接 TaskFlow Web 服务，请检查网络后重新启动应用。"),
        )}`,
      );
    }
  } else {
    await mainWindow.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(
        buildStatusPage("TaskFlow 桌面端", "尚未配置 TaskFlow Web 地址。"),
      )}`,
    );
  }

  mainWindow.on("closed", () => {
    mainWindow = undefined;
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (desktopTray?.show()) return;
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.show();
    mainWindow?.focus();
  });
  app.whenReady().then(async () => {
    const { autoUpdater } = require("electron-updater");
    const updates = createUpdateController({
      app,
      updater: autoUpdater,
      notify: (state) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("taskflow:updates:changed", state);
      },
    });
    registerIpcHandlers({ updates, onContextChanged: () => assistantPanel?.contextChanged() });
    await registerLocalAppProtocol();

    try {
      await initializeDatabase();
    } catch (error) {
      console.error("[TaskFlow] 本地数据库初始化失败。", error);
    }

    await createMainWindow();
    if (process.platform === "win32") initializeDesktopAssistant();
    desktopControls = createDesktopControls({
      app,
      BrowserWindow,
      Menu,
      globalShortcut,
      screen,
      ipcMain,
      getMainWindow: () => mainWindow,
      startUrl: getConfiguredStartUrl(),
      secureWindow: secureQuickWindow,
      getWorkspace: () => getWorkspace(getDatabase()),
      createTask: (input) => createLocalTask(getDatabase(), input.accountId, input.task),
      showAssistantBubble: assistantBubble?.show,
    });
    if (process.platform === "win32") {
      try {
        desktopTray = createTrayController({
          app,
          Tray,
          Menu,
          nativeImage,
          iconPath: path.join(__dirname, "assets", "tray.ico"),
          getWindow: () => mainWindow,
          quickCreate: () => desktopControls.showQuick(),
          assistantBubble,
        });
      } catch (error) {
        console.error("[TaskFlow] 托盘初始化失败。", error);
      }
    }
    if (app.isPackaged && process.platform === "win32" && process.env.TASKFLOW_DISABLE_UPDATE_CHECK !== "1") {
      const timer = setTimeout(() => void updates.check(), 10_000);
      timer.unref();
      const interval = setInterval(() => void updates.check(), 6 * 60 * 60 * 1000);
      interval.unref();
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createMainWindow();
      }
    });
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("will-quit", () => {
  desktopTray?.destroy();
  closeDatabase();
});
