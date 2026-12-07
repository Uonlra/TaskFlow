const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { test } = require("node:test");
const { createAssistantPanel } = require("./assistant-panel.cjs");

function fixture() {
  const app = new EventEmitter();
  const screen = new EventEmitter();
  let area = { x: -1280, y: 0, width: 1280, height: 720 };
  screen.getDisplayMatching = () => ({ workArea: area });
  const handlers = new Map();
  const windows = [];
  let errors = 0;
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.bounds = options;
      this.visible = false;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      windows.push(this);
    }
    setMenu() {}
    focus() {}
    setBounds(bounds) {
      this.bounds = bounds;
    }
    show() {
      this.visible = true;
    }
    hide() {
      this.visible = false;
    }
    destroy() {
      this.emit("closed");
    }
    loadURL(url) {
      this.webContents.mainFrame = { url };
      return new Promise((resolve, reject) => {
        this.finish = resolve;
        this.fail = reject;
      });
    }
  }
  const panel = createAssistantPanel({
    app,
    screen,
    BrowserWindow,
    startUrl: "http://localhost:3000/",
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), removeHandler: (name) => handlers.delete(name) },
    getContext: () => ({ accountId: "local:device", syncEnabled: false }),
    searchTasks: (input) => input,
    onLoadError: () => errors++,
  });
  const anchor = { x: -90, y: 622, width: 64, height: 64 };
  return {
    app,
    screen,
    windows,
    panel,
    anchor,
    errors: () => errors,
    handlers,
    setArea: (next) => {
      area = next;
    },
  };
}

test("待加载面板可收起，重开复用窗口，拔屏后整窗回到可用区", async () => {
  const s = fixture();
  s.panel.show(s.anchor);
  const [window] = s.windows;
  assert.equal(window.bounds.x, -518);
  s.panel.hide();
  window.finish();
  await Promise.resolve();
  assert.equal(window.visible, false);
  s.panel.show(s.anchor);
  assert.equal(s.windows.length, 1);
  assert.equal(window.visible, true);
  s.setArea({ x: 0, y: 0, width: 400, height: 500 });
  s.screen.emit("display-removed");
  assert.deepEqual(window.bounds, { x: 0, y: 0, width: 400, height: 500 });
  s.app.emit("before-quit");
  assert.equal(s.handlers.size, 0);
});

test("加载失败后可重新打开，IPC 只接受面板自己的顶层页面", async () => {
  const s = fixture();
  s.panel.show(s.anchor);
  s.windows[0].fail(new Error("offline"));
  await new Promise(setImmediate);
  assert.equal(s.errors(), 1);
  s.panel.show(s.anchor);
  assert.equal(s.windows.length, 2);
  const contents = s.windows[1].webContents;
  const context = s.handlers.get("taskflow:assistant:context");
  const read = () => context({ sender: contents, senderFrame: contents.mainFrame });
  const search = s.handlers.get("taskflow:assistant:search");
  const input = { accountId: "local:device", query: "周会", page: 1 };
  assert.deepEqual(search({ sender: contents, senderFrame: contents.mainFrame }, input), input);
  assert.throws(() => search({ sender: contents, senderFrame: { ...contents.mainFrame } }, input));
  assert.equal(read().accountId, "local:device");
  contents.mainFrame.url = "http://localhost:3000/desktop-assistant";
  assert.equal(read().accountId, "local:device");
  assert.throws(() => context({ sender: contents, senderFrame: { ...contents.mainFrame } }));
  assert.throws(() => context({ sender: s.windows[0].webContents, senderFrame: s.windows[0].webContents.mainFrame }));
  contents.mainFrame.url = "http://localhost:3000/tasks";
  assert.throws(read);
  contents.mainFrame.url = "http://localhost:3001/desktop-assistant/";
  assert.throws(read);
  s.app.emit("before-quit");
});
