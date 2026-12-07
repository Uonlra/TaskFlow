const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const SIZE = 64;
const CHANNEL = "taskflow:assistant:bubble";
const PAGE = path.join(__dirname, "assistant-bubble.html");
const PAGE_URL = pathToFileURL(PAGE).href;
const displayEvents = ["display-added", "display-removed", "display-metrics-changed"];

function clamp(value, max) {
  return Math.max(0, Math.min(Math.round(value), max));
}

function createAssistantBubble({
  app,
  BrowserWindow,
  screen,
  ipcMain,
  onOpen,
  onHide,
  onDragStart,
  onVisibilityChange,
}) {
  const settingsPath = path.join(app.getPath("userData"), "assistant-bubble.json");
  let visible = true;
  let placement;
  try {
    const saved = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    visible = saved.visible !== false;
    if (Number.isSafeInteger(saved.placement?.x) && Number.isSafeInteger(saved.placement.y)) {
      placement = saved.placement;
    }
  } catch {
    // First run or invalid preferences use the primary display.
  }

  function save() {
    try {
      fs.writeFileSync(settingsPath + ".tmp", JSON.stringify({ visible, placement }));
      fs.renameSync(settingsPath + ".tmp", settingsPath);
    } catch (error) {
      console.warn("无法保存任务助手气泡位置。", error.message);
    }
  }

  function restoredPosition() {
    const savedDisplay = placement && screen.getAllDisplays().find((display) => display.id === placement.displayId);
    const area = (savedDisplay || screen.getPrimaryDisplay()).workArea;
    return {
      x: area.x + clamp(savedDisplay ? placement.x : area.width - SIZE - 16, area.width - SIZE),
      y: area.y + clamp(savedDisplay ? placement.y : area.height - SIZE - 16, area.height - SIZE),
    };
  }

  let bubble;
  let ready = false;
  let dragging = false;
  let destroyed = false;

  function show() {
    if (destroyed) return;
    if (!visible) {
      visible = true;
      save();
      onVisibilityChange?.(true);
    }
    if (bubble) {
      if (ready) bubble.showInactive();
      return;
    }
    const window = new BrowserWindow({
      ...restoredPosition(),
      width: SIZE,
      height: SIZE,
      title: "任务助手气泡 · TaskFlow",
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      show: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      webPreferences: {
        preload: path.join(__dirname, "assistant-bubble-preload.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    bubble = window;
    window.setMenu(null);
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-frame-navigate", (event) => event.preventDefault());
    window.once("ready-to-show", () => {
      ready = true;
      if (visible) window.showInactive();
    });
    window.on("close", (event) => {
      event.preventDefault();
      hide();
    });
    window.once("closed", () => {
      bubble = undefined;
      ready = false;
      dragging = false;
    });
    void window.loadFile(PAGE).catch((error) => {
      if (window.isDestroyed()) return;
      console.warn("无法加载任务助手气泡。", error.message);
      window.destroy();
    });
  }

  function hide() {
    if (destroyed || !visible) return;
    visible = false;
    dragging = false;
    bubble?.hide();
    onHide?.();
    save();
    onVisibilityChange?.(false);
  }

  function handleGesture(event, action, point) {
    if (!visible || !bubble || event.sender !== bubble.webContents) return;
    if (event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== PAGE_URL) return;
    if (action === "open" && !dragging) {
      onOpen(bubble.getBounds());
    } else if (action === "end" && dragging) {
      dragging = false;
      save();
    } else if (action === "move") {
      if (![point?.x, point?.y, point?.offsetX, point?.offsetY].every(Number.isFinite)) return;
      const cursor = { x: Math.round(point.x), y: Math.round(point.y) };
      if (Math.abs(cursor.x) > 0x7fffffff || Math.abs(cursor.y) > 0x7fffffff) return;
      const display = screen.getDisplayNearestPoint(cursor);
      const area = display.workArea;
      const x = clamp(cursor.x - clamp(point.offsetX, SIZE) - area.x, area.width - SIZE);
      const y = clamp(cursor.y - clamp(point.offsetY, SIZE) - area.y, area.height - SIZE);
      if (!dragging) onDragStart?.();
      dragging = true;
      placement = { displayId: display.id, x, y };
      bubble.setPosition(area.x + x, area.y + y);
    }
  }

  function reposition() {
    if (!bubble) return;
    const { x, y } = restoredPosition();
    bubble.setPosition(x, y);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (dragging) save();
    ipcMain.removeListener(CHANNEL, handleGesture);
    for (const event of displayEvents) screen.removeListener(event, reposition);
    app.removeListener("before-quit", destroy);
    bubble?.destroy();
  }

  ipcMain.on(CHANNEL, handleGesture);
  for (const event of displayEvents) screen.on(event, reposition);
  app.once("before-quit", destroy);
  if (visible) show();
  return {
    show,
    hide,
    isVisible: () => !destroyed && visible,
    getBounds: () => bubble?.getBounds(),
    destroy,
  };
}

module.exports = { createAssistantBubble };
