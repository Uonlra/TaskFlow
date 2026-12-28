// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceSettings } from "./workspace-settings";
import { GUEST_TASKS_STORAGE_KEY, useTaskStore } from "@/features/tasks/store/task-store";
import { remoteTaskRepository } from "@/features/tasks/repositories/remote-task-repository";
import { parseTaskImportPayload } from "@/features/tasks/utils/task-transfer";
import type { Task } from "@/features/tasks/types/task.types";
import type { TaskflowDesktopBridge } from "@/shared/lib/desktop/bridge";

const auth = vi.hoisted(() => ({ user: null as { id: string; name: string } | null, isLoading: false }));
vi.mock("@/features/auth/providers/auth-provider", () => ({ useAuth: () => auth }));
vi.mock("@/shared/providers/toast-provider", () => ({ useToast: () => ({ showToast: vi.fn() }) }));

afterEach(() => {
  auth.user = null;
  window.sessionStorage.removeItem(GUEST_TASKS_STORAGE_KEY);
  delete window.taskflowDesktop;
  useTaskStore.setState({ tasks: [] });
  vi.restoreAllMocks();
});

it("当前工作区显示异常同步记录，并随重读结果更新", async () => {
  auth.user = { id: "owner", name: "测试账户" };
  const downloadIssues = vi
    .fn()
    .mockResolvedValueOnce([{ taskId: "unreadable", reason: "invalid" }])
    .mockResolvedValue([]);
  window.taskflowDesktop = {
    isDesktop: true,
    workspace: { get: async () => ({ accountId: "owner", syncEnabled: true }) },
    syncQueue: { downloadIssues },
  } as unknown as TaskflowDesktopBridge;
  render(<WorkspaceSettings />);
  expect(await screen.findByText("1 条云端记录待修复")).toBeInTheDocument();
  expect(screen.getByText("unreadable")).toBeInTheDocument();
  expect(downloadIssues).toHaveBeenCalledWith({ accountId: "owner" });
  await act(async () => window.dispatchEvent(new Event("taskflow:tasks-refreshed")));
  expect(screen.queryByText("1 条云端记录待修复")).not.toBeInTheDocument();
});

it.each(["访客", "云端", "本机"] as const)("%s 设置备份使用完整工作区数据且可从任务页导入", async (mode) => {
  const task: Task = {
    id: "stored-task",
    title: mode + "任务",
    description: "",
    status: "done",
    priority: "low",
    tags: ["验收"],
    createdAt: "2026-12-01T04:00:00.000Z",
  };
  const remote = vi.spyOn(remoteTaskRepository, "exportAll").mockResolvedValue([task]);
  const local = vi.fn().mockResolvedValue([task]);
  if (mode === "云端") auth.user = { id: "test-account", name: "测试" };
  if (mode === "访客") {
    window.sessionStorage.setItem(GUEST_TASKS_STORAGE_KEY, JSON.stringify([task]));
    // A cold settings route or a late account operation can leave unrelated store data.
    useTaskStore.setState({
      tasks: [
        { ...task, title: "上个账号私有记录" },
        { ...task, id: "another" },
      ],
    });
  }
  if (mode === "本机") {
    window.taskflowDesktop = {
      isDesktop: true,
      workspace: { get: async () => ({ accountId: "local:device", syncEnabled: false }) },
      localTasks: { list: local },
    } as unknown as TaskflowDesktopBridge;
  }
  const capture = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:settings-export");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  render(<WorkspaceSettings />);
  if (mode === "访客") expect(screen.getByText(/全部 1 项任务/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "导出备份" }));
  expect(await screen.findByText("已生成包含 1 项任务的 JSON 备份。")).toBeInTheDocument();
  const file = capture.mock.calls[0][0] as Blob;
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsText(file);
  });
  expect(parseTaskImportPayload(JSON.parse(text))).toMatchObject([{ title: task.title, tags: "验收" }]);
  expect(remote).toHaveBeenCalledTimes(mode === "云端" ? 1 : 0);
  expect(local).toHaveBeenCalledTimes(mode === "本机" ? 1 : 0);
});

it("账号导出期间退出登录会忽略旧请求，回到当前标签页", async () => {
  auth.user = { id: "previous", name: "之前的账号" };
  let finish!: (value: Task[]) => void;
  vi.spyOn(remoteTaskRepository, "exportAll").mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const download = vi.spyOn(URL, "createObjectURL");
  const { rerender } = render(<WorkspaceSettings />);
  fireEvent.click(screen.getByRole("button", { name: "导出备份" }));
  auth.user = null;
  rerender(<WorkspaceSettings />);
  await act(async () => finish([]));
  expect(download).not.toHaveBeenCalled();
  expect(screen.getByText(/当前标签页 · 全部 0 项任务/)).toBeInTheDocument();
});

it("已处理冲突按当前账号读取，恢复历史只创建副本", async () => {
  auth.user = { id: "owner", name: "原账号" };
  const task = { id: "task", title: "会议", description: "重要会议记录", priority: "medium", tags: [] };
  const restoreHistory = vi.fn().mockResolvedValue({ ...task, id: "copy" });
  window.taskflowDesktop = {
    isDesktop: true,
    workspace: { get: async () => ({ accountId: "owner", syncEnabled: true }) },
    syncQueue: {
      history: async () => [{ id: 8, source: "local", savedAt: "2026-12-01T00:00:00Z", task }],
      restoreHistory,
    },
    localTasks: { list: async () => [task] },
  } as unknown as TaskflowDesktopBridge;
  render(<WorkspaceSettings />);
  fireEvent.click(await screen.findByRole("button", { name: "查看同步冲突历史" }));
  fireEvent.click(await screen.findByText(/本地 · 会议/));
  fireEvent.click(screen.getByRole("button", { name: "恢复为副本" }));
  expect(await screen.findByText("已恢复为独立任务，原任务保持不变。")).toBeInTheDocument();
  expect(restoreHistory).toHaveBeenCalledWith({ accountId: "owner", id: 8 });
});
it("Electron 登出后保留活动本机工作区，暂停云同步；用另一个账号登录时提示切换", async () => {
  let syncEnabled = true;
  const currentWorkspace = vi.fn(async () => ({ accountId: "owner", syncEnabled }));
  window.taskflowDesktop = {
    isDesktop: true,
    workspace: { get: currentWorkspace },
  } as unknown as TaskflowDesktopBridge;
  auth.user = { id: "owner", name: "原账号" };
  const { rerender } = render(<WorkspaceSettings />);
  expect(await screen.findByText("已连接云端")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "立即同步" })).toBeInTheDocument();
  syncEnabled = false;
  auth.user = null;
  rerender(<WorkspaceSettings />);
  expect(await screen.findByText("仅本机")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "立即同步" })).toBeNull();
  expect(screen.getByRole("link", { name: "前往账户" })).toHaveAttribute("href", "/settings?section=account");
  auth.user = { id: "other", name: "另一个账号" };
  rerender(<WorkspaceSettings />);
  expect(await screen.findByText("其他账号工作区")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "切换并连接当前账户" })).toBeInTheDocument();
});
