const path = require("node:path");

function panelBounds(area, anchor) {
  const width = Math.min(420, area.width);
  const height = Math.min(580, area.height);
  const left = anchor.x - width - 8;
  const right = anchor.x + anchor.width + 8;
  return {
    x: Math.max(area.x, Math.min(left >= area.x ? left : right, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(anchor.y + anchor.height - height, area.y + area.height - height)),
    width,
    height,
  };
}

function createAssistantPanel({
  app,
  BrowserWindow,
  ipcMain,
  screen,
  startUrl,
  getContext,
  searchTasks,
  saveTask,
  openTask,
  onLoadError,
}) {
  const url = new URL("/desktop-assistant/", startUrl);
  let panel;
  let anchor;
  let loaded = false;
  let requested = false;
  let destroyed = false;

  function isPanelPage(value) {
    if (!URL.canParse(value)) return false;
    const target = new URL(value);
    return (
      target.protocol === url.protocol &&
      target.host === url.host &&
      target.pathname.replace(/\/$/, "") === "/desktop-assistant"
    );
  }

  function reposition() {
    if (panel && requested) panel.setBounds(panelBounds(screen.getDisplayMatching(anchor).workArea, anchor));
  }

  function hide() {
    requested = false;
    panel?.hide();
  }

  function reveal() {
    if (!requested || !loaded) return;
    panel.show();
    panel.focus();
  }

  function show(bounds) {
    if (destroyed) return;
    anchor = bounds;
    requested = true;
    if (panel) {
      reposition();
      reveal();
      return;
    }

    const window = new BrowserWindow({
      ...panelBounds(screen.getDisplayMatching(anchor).workArea, anchor),
      title: "AI 任务助手",
      frame: false,
      show: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      backgroundColor: "#ffffff",
      webPreferences: {
        preload: path.join(__dirname, "assistant-panel-preload.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    panel = window;
    window.setMenu(null);
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    function guardNavigation(event) {
      if (!event.isMainFrame || !isPanelPage(event.url)) event.preventDefault();
    }
    window.webContents.on("will-frame-navigate", guardNavigation);
    window.webContents.on("will-redirect", guardNavigation);
    window.on("close", (event) => {
      event.preventDefault();
      hide();
    });
    window.once("closed", () => {
      panel = undefined;
      loaded = false;
    });
    window.webContents.on("render-process-gone", () => window.destroy());
    void window
      .loadURL(url.href)
      .then(() => {
        if (window !== panel) return;
        loaded = true;
        reveal();
      })
      .catch(() => {
        if (window !== panel) return;
        window.destroy();
        if (requested) onLoadError();
      });
  }

  const handlers = { context: getContext, search: searchTasks, save: saveTask, "open-task": openTask, hide };
  for (const [action, handle] of Object.entries(handlers)) {
    ipcMain.handle("taskflow:assistant:" + action, (event, input) => {
      if (
        event.sender !== panel?.webContents ||
        event.senderFrame !== event.sender.mainFrame ||
        !isPanelPage(event.senderFrame?.url)
      )
        throw new Error("请在桌面助手窗口中操作。");
      return handle(input);
    });
  }
  const displayEvents = ["display-removed", "display-metrics-changed"];
  for (const event of displayEvents) screen.on(event, reposition);
  function destroy() {
    destroyed = true;
    requested = false;
    for (const action of Object.keys(handlers)) ipcMain.removeHandler("taskflow:assistant:" + action);
    for (const event of displayEvents) screen.removeListener(event, reposition);
    panel?.destroy();
    app.removeListener("before-quit", destroy);
  }
  app.once("before-quit", destroy);
  return {
    show,
    hide,
    contextChanged: () => panel?.webContents.send("taskflow:assistant:context-changed"),
  };
}

module.exports = { createAssistantPanel };
