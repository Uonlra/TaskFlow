// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopAssistantBridge } from "@/shared/lib/desktop/assistant-bridge";
import { DesktopAssistant } from "./desktop-assistant";
import { assistantAccountHeader } from "./draft-contract";
import { readPendingTaskConfirmation } from "./pending-task-confirmation";

const request = vi.fn<typeof fetch>();
const bridge = {
  getContext: vi.fn<DesktopAssistantBridge["getContext"]>(),
  searchTasks: vi.fn<DesktopAssistantBridge["searchTasks"]>(),
  onContextChanged: vi.fn<DesktopAssistantBridge["onContextChanged"]>(),
  saveTask: vi.fn<DesktopAssistantBridge["saveTask"]>(),
  openTask: vi.fn<DesktopAssistantBridge["openTask"]>(),
  hide: vi.fn(),
};

describe("桌面助手窗口", () => {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal ??= function () {
      this.open = true;
    };
  });
  beforeEach(() => {
    vi.resetAllMocks();
    sessionStorage.clear();
    vi.stubGlobal("taskflowAssistantPanel", bridge);
    vi.stubGlobal("fetch", request);
    bridge.getContext.mockResolvedValue({ accountId: "local:device", syncEnabled: false });
    bridge.onContextChanged.mockReturnValue(() => {});
    bridge.openTask.mockResolvedValue(undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("离线工作区检索通过桌面桥接读取，并在主窗口打开所选任务", async () => {
    const user = userEvent.setup();
    bridge.searchTasks.mockResolvedValue({
      tasks: [{ id: "local-1", title: "周会纪要", status: "done", priority: "low" }],
      total: 1,
      page: 1,
      hasNext: false,
    });
    render(<DesktopAssistant />);
    await user.click(await screen.findByRole("button", { name: "搜索任务" }));
    await user.type(screen.getByRole("searchbox", { name: "关键词" }), "周会");
    await user.click(screen.getByRole("button", { name: "搜索" }));
    await user.click(await screen.findByRole("button", { name: "周会纪要" }));
    expect(bridge.searchTasks).toHaveBeenCalledWith("local:device", "周会", 1);
    expect(bridge.openTask).toHaveBeenCalledWith("local:device", "local-1");
    expect(bridge.saveTask).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("本地填写只在确认后写入，查看任务交给主窗口", async () => {
    const user = userEvent.setup();
    bridge.saveTask.mockResolvedValue({ id: "local-task" });
    render(<DesktopAssistant />);
    await user.type(await screen.findByRole("textbox", { name: "任务标题" }), "整理会议记录");
    await user.click(screen.getByRole("button", { name: "收起 AI 助手" }));
    expect(bridge.hide).toHaveBeenCalledOnce();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(screen.getByRole("textbox", { name: "任务标题" })).toHaveValue("整理会议记录");
    expect(bridge.saveTask).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "确认创建" }));
    expect(bridge.saveTask).toHaveBeenCalledWith(
      "local:device",
      expect.objectContaining({ title: "整理会议记录" }),
      expect.any(String),
    );
    await user.click(await screen.findByRole("button", { name: "查看任务" }));
    expect(bridge.openTask).toHaveBeenCalledWith("local:device", "local-task");
    expect(request).not.toHaveBeenCalled();
  });

  it("暂停同一账号时清除待核对的任务", async () => {
    const user = userEvent.setup();
    bridge.getContext.mockResolvedValue({ accountId: "pilot-1", syncEnabled: true });
    request.mockResolvedValue(Response.json({ enabled: false }));
    bridge.saveTask.mockRejectedValue(new Error("lost reply"));
    render(<DesktopAssistant />);
    await user.type(await screen.findByRole("textbox", { name: "任务标题" }), "原会话任务");
    await user.click(screen.getByRole("button", { name: "确认创建" }));
    expect(await screen.findByRole("button", { name: "重新核对" })).toBeVisible();
    expect(readPendingTaskConfirmation("pilot-1")).not.toBeNull();
    bridge.getContext.mockResolvedValue({ accountId: "pilot-1", syncEnabled: false });
    await act(async () => bridge.onContextChanged.mock.calls[0][0]());
    expect(readPendingTaskConfirmation("pilot-1")).toBeNull();
    expect(await screen.findByRole("textbox", { name: "任务标题" })).toHaveValue("");
    expect(screen.queryByText("原会话任务")).not.toBeInTheDocument();
  });

  it("临时断网保留指令，迟到的模型回复无法覆盖手动内容", async () => {
    const user = userEvent.setup();
    let reply!: (response: Response) => void;
    bridge.getContext.mockResolvedValue({ accountId: "pilot-1", syncEnabled: true });
    request.mockResolvedValueOnce(Response.json({ enabled: true, accountId: "pilot-1" }));
    request.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          reply = resolve;
        }),
    );
    render(<DesktopAssistant />);
    await user.type(await screen.findByRole("textbox", { name: "任务指令" }), "下周核对预算");
    await user.click(screen.getByRole("button", { name: "生成草稿" }));
    const signal = request.mock.calls[1][1]?.signal;
    const offline = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    try {
      await act(async () => {
        window.dispatchEvent(new Event("offline"));
      });
      expect(signal?.aborted).toBe(true);
      expect(await screen.findByRole("textbox", { name: "任务描述" })).toHaveValue("下周核对预算");
      await user.type(screen.getByRole("textbox", { name: "任务标题" }), "核对预算");
      await act(async () =>
        reply(
          Response.json({ kind: "draft", draft: { title: "旧回复", priority: "low", dueDate: null }, notices: [] }),
        ),
      );
      expect(screen.getByRole("textbox", { name: "任务标题" })).toHaveValue("核对预算");
      expect(screen.getByRole("button", { name: "确认创建" })).toBeEnabled();
    } finally {
      offline.mockRestore();
    }
  });

  it("在线生成前核对工作区，切换账号后丢弃旧草稿", async () => {
    const user = userEvent.setup();
    bridge.getContext.mockResolvedValue({ accountId: "pilot-1", syncEnabled: true });
    request.mockResolvedValueOnce(Response.json({ enabled: true, accountId: "pilot-1" }));
    request.mockResolvedValueOnce(
      Response.json({ kind: "draft", draft: { title: "写报告", priority: "low", dueDate: null }, notices: [] }),
    );
    render(<DesktopAssistant />);
    await user.type(await screen.findByRole("textbox", { name: "任务指令" }), "写报告");
    await user.click(screen.getByRole("button", { name: "生成草稿" }));
    expect(await screen.findByRole("textbox", { name: "任务标题" })).toHaveValue("写报告");
    expect(request).toHaveBeenLastCalledWith(
      "/api/assistant/task-draft",
      expect.objectContaining({
        headers: expect.objectContaining({ [assistantAccountHeader]: "pilot-1" }),
      }),
    );

    bridge.getContext.mockResolvedValue({ accountId: "pilot-2", syncEnabled: false });
    await user.click(screen.getByRole("button", { name: "生成草稿" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("当前工作区的模型服务不可用");
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => bridge.onContextChanged.mock.calls[0][0]());
    expect(screen.getByRole("textbox", { name: "任务标题" })).toHaveValue("");
    expect(screen.queryByRole("textbox", { name: "任务指令" })).not.toBeInTheDocument();
    expect(bridge.saveTask).not.toHaveBeenCalled();
  });
});
