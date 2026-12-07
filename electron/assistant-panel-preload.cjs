const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("taskflowAssistantPanel", {
  getContext: () => ipcRenderer.invoke("taskflow:assistant:context"),
  searchTasks: (accountId, query, page) => ipcRenderer.invoke("taskflow:assistant:search", { accountId, query, page }),
  saveTask: (accountId, values, key) => ipcRenderer.invoke("taskflow:assistant:save", { accountId, values, key }),
  openTask: (accountId, taskId) => ipcRenderer.invoke("taskflow:assistant:open-task", { accountId, taskId }),
  hide: () => ipcRenderer.invoke("taskflow:assistant:hide"),
  onContextChanged: (listener) => {
    const handler = () => listener();
    ipcRenderer.on("taskflow:assistant:context-changed", handler);
    return () => ipcRenderer.removeListener("taskflow:assistant:context-changed", handler);
  },
});
