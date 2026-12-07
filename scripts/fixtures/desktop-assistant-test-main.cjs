const path = require("node:path");
const { app, Menu, session } = require("electron");

if (app.isPackaged || !process.env.TASKFLOW_ASSISTANT_TEST_PROFILE) throw new Error("An isolated profile is required");
app.setPath("userData", path.resolve(process.env.TASKFLOW_ASSISTANT_TEST_PROFILE));
app.once("ready", () => {
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
    (_request, callback) => callback({ cancel: true }),
  );
});
const buildMenu = Menu.buildFromTemplate.bind(Menu);
Menu.buildFromTemplate = (items) => {
  const menu = buildMenu(items);
  if (menu.getMenuItemById("desktop-assistant-bubble")) globalThis.assistantSmokeTray = menu;
  return menu;
};
require("../../electron/main.cjs");
