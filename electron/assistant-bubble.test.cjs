const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createAssistantBubble } = require("./assistant-bubble.cjs");

function setup(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "taskflow-bubble-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const app = new EventEmitter();
  app.getPath = () => directory;
  const ipcMain = new EventEmitter();
  const screen = new EventEmitter();
  const primary = { id: 1, scaleFactor: 1.5, workArea: { x: 0, y: 0, width: 900, height: 600 } };
  const left = { id: 2, scaleFactor: 1, workArea: { x: -1200, y: -50, width: 1200, height: 750 } };
  screen.displays = [primary, left];
  screen.getAllDisplays = () => screen.displays;
  screen.getPrimaryDisplay = () => primary;
  screen.getDisplayNearestPoint = (point) => (point.x < 0 && screen.displays.includes(left) ? left : primary);
  const windows = [];
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.setPosition(options.x, options.y);
      this.visible = false;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = t.mock.fn();
      windows.push(this);
    }
    setPosition(x, y) {
      this.bounds = { x, y, width: this.options.width, height: this.options.height };
    }
    getBounds() {
      return this.bounds;
    }
    setMenu() {}
    setVisibleOnAllWorkspaces() {}
    showInactive() {
      this.visible = true;
    }
    hide() {
      this.visible = false;
    }
    async loadFile(file) {
      this.webContents.mainFrame = { url: pathToFileURL(file).href };
    }
    destroy() {
      this.emit("closed");
    }
  }
  const open = t.mock.fn();
  const hide = t.mock.fn();
  const dragStart = t.mock.fn();
  const visibilityChange = t.mock.fn();
  const create = () =>
    createAssistantBubble({
      app,
      ipcMain,
      screen,
      BrowserWindow,
      onOpen: open,
      onHide: hide,
      onDragStart: dragStart,
      onVisibilityChange: visibilityChange,
    });
  const send = (action, point, event) => {
    const sender = windows.at(-1).webContents;
    ipcMain.emit("taskflow:assistant:bubble", event ?? { sender, senderFrame: sender.mainFrame }, action, point);
  };
  return {
    app,
    screen,
    primary,
    left,
    create,
    send,
    open,
    hide,
    dragStart,
    visibilityChange,
    ipcMain,
    get window() {
      return windows.at(-1);
    },
  };
}

test("dragging persists display-relative DIP coordinates and visibility across restarts", (t) => {
  const state = setup(t);
  let controller = state.create();
  state.window.emit("ready-to-show");
  assert.equal(state.window.visible, true);
  assert.equal(state.window.options.alwaysOnTop, true);
  assert.equal(state.window.options.skipTaskbar, true);
  assert.deepEqual(controller.getBounds(), { x: 820, y: 520, width: 64, height: 64 });
  state.send("move", { x: -300, y: 100, offsetX: 16, offsetY: 24 });
  state.send("move", { x: -302, y: 99, offsetX: 16, offsetY: 24 });
  state.send("open");
  assert.equal(state.open.mock.callCount(), 0);
  assert.equal(state.dragStart.mock.callCount(), 1);
  state.send("end");
  assert.deepEqual(controller.getBounds(), { x: -318, y: 75, width: 64, height: 64 });
  state.send("open");
  assert.deepEqual(state.open.mock.calls[0].arguments[0], controller.getBounds());
  controller.hide();
  assert.equal(state.window.visible, false);
  assert.equal(state.hide.mock.callCount(), 1);
  controller.destroy();
  controller = state.create();
  assert.equal(controller.isVisible(), false);
  assert.equal(controller.getBounds(), undefined);
  state.left.workArea.x = -1000;
  controller.show();
  state.window.emit("ready-to-show");
  assert.deepEqual(controller.getBounds(), { x: -118, y: 75, width: 64, height: 64 });
  assert.deepEqual(
    state.visibilityChange.mock.calls.map((call) => call.arguments),
    [[false], [true]],
  );
  controller.destroy();
});

test("drag clamping, resolution changes and unplugging keep the bubble in the work area", (t) => {
  const state = setup(t);
  const controller = state.create();
  state.send("move", { x: -1, y: 1500, offsetX: 2, offsetY: 0 });
  state.send("end");
  assert.deepEqual(controller.getBounds(), { x: -64, y: 636, width: 64, height: 64 });
  state.left.workArea.height = 600;
  state.screen.emit("display-metrics-changed");
  assert.equal(controller.getBounds().y, 486);
  state.screen.displays = [state.primary];
  state.screen.emit("display-removed");
  assert.deepEqual(controller.getBounds(), { x: 820, y: 520, width: 64, height: 64 });
  controller.destroy();
});

test("accept gestures only from the bubble's loaded main frame and clean up on quit", (t) => {
  const state = setup(t);
  const controller = state.create();
  const sender = state.window.webContents;
  state.send("open", null, { sender: {}, senderFrame: sender.mainFrame });
  state.send("open", null, { sender, senderFrame: { ...sender.mainFrame } });
  sender.mainFrame.url = "about:blank";
  state.send("open");
  assert.equal(state.open.mock.callCount(), 0);
  controller.hide();
  state.window.emit("ready-to-show");
  assert.equal(state.window.visible, false);
  state.app.emit("before-quit");
  assert.equal(controller.getBounds(), undefined);
  assert.equal(state.ipcMain.listenerCount("taskflow:assistant:bubble"), 0);
  assert.equal(state.screen.listenerCount("display-removed"), 0);
  controller.show();
  assert.equal(controller.isVisible(), false);
  controller.destroy();
});
