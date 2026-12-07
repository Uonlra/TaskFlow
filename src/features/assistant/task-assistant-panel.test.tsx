// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TaskAssistantPanel } from "./task-assistant-panel";
import { ApiRequestError } from "@/shared/lib/api/client";
import { readPendingTaskConfirmation } from "./pending-task-confirmation";
import type { AssistantSearchPage, SearchAssistantTasks } from "./task-search-contract";

const fetchTaskDraft = vi.fn<typeof fetch>();
const exampleDraft = {
  kind: "draft",
  draft: { title: "交项目报告", dueDate: "2026-12-04", priority: "high" },
  notices: [],
};

describe("TaskAssistantPanel", () => {
  beforeAll(() => {
    // jsdom exposes the dialog element but does not implement its modal behavior.
    HTMLDialogElement.prototype.showModal ??= function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function () {
      this.open = false;
    };
  });

  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
    fetchTaskDraft.mockReset().mockImplementation(async () => Response.json(exampleDraft));
    vi.stubGlobal("fetch", fetchTaskDraft);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("搜索切换关键词时忽略迟到的结果，翻页失败可按原页重试，创建草稿仍可继续", async () => {
    const user = userEvent.setup();
    const search = vi.fn<SearchAssistantTasks>();
    let finishOld!: (page: AssistantSearchPage) => void;
    const task = { id: "a", title: "周会议程", priority: "low" as const, status: "done" as const };
    const first = { tasks: [task], page: 1, total: 11, hasNext: true };
    search.mockImplementationOnce(() => new Promise((resolve) => (finishOld = resolve)));
    search.mockResolvedValueOnce(first);
    search.mockRejectedValueOnce(new Error("network"));
    search.mockResolvedValueOnce({
      ...first,
      tasks: [{ ...task, id: "b", title: "周会总结" }],
      page: 2,
      hasNext: false,
    });
    const save = vi.fn();
    render(
      <TaskAssistantPanel
        accountId="account-1"
        open
        onClose={vi.fn()}
        onCreate={save}
        onReload={vi.fn()}
        onSearch={search}
      />,
    );
    await user.type(screen.getByLabelText("任务指令"), "准备预算");
    await user.click(screen.getByRole("button", { name: "搜索任务" }));
    const input = screen.getByRole("searchbox", { name: "关键词" });
    await user.type(input, "搜索算法{Enter}");
    const [oldKeyword, , oldSignal] = search.mock.calls[0];
    expect(oldKeyword).toBe("搜索算法");
    await user.clear(input);
    await user.type(input, "帮我找周会相关的任务{Enter}");
    expect(oldSignal.aborted).toBe(true);
    expect(search).toHaveBeenLastCalledWith("周会", 1, expect.any(AbortSignal));
    expect(await screen.findByRole("link", { name: "周会议程" })).toHaveAttribute("href", "/tasks/a");
    await act(async () => finishOld({ ...first, tasks: [{ ...task, title: "旧结果" }] }));
    expect(screen.queryByText("旧结果")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("搜索失败");
    await user.click(screen.getByRole("button", { name: "重试搜索" }));
    expect(search).toHaveBeenLastCalledWith("周会", 2, expect.any(AbortSignal));
    expect(await screen.findByRole("link", { name: "周会总结" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "新建任务" }));
    expect(screen.getByLabelText("任务指令")).toHaveValue("准备预算");
    expect(save).not.toHaveBeenCalled();
    expect(fetchTaskDraft).not.toHaveBeenCalled();
  });

  it("preserves an arbitrary instruction for manual entry after a timeout", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockResolvedValue("task-1");
    fetchTaskDraft.mockResolvedValueOnce(Response.json({ message: "生成超时，请稍后重试。" }, { status: 504 }));
    render(
      <TaskAssistantPanel
        accountId="account-1"
        open
        onClose={vi.fn()}
        onCreate={onCreate}
        onReload={vi.fn().mockResolvedValue(true)}
      />,
    );

    const panel = within(screen.getByRole("dialog", { name: "AI 助手" }));
    const instruction = panel.getByRole("textbox", { name: "任务指令" });
    await user.type(instruction, "下周一预约牙医");
    await user.click(panel.getByRole("button", { name: "生成草稿" }));

    expect(await panel.findByRole("alert")).toHaveTextContent("生成超时，请稍后重试。");
    expect(fetchTaskDraft).toHaveBeenCalledWith(
      "/api/assistant/task-draft",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ text: "下周一预约牙医", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        signal: expect.any(AbortSignal),
      }),
    );
    expect(instruction).toHaveValue("下周一预约牙医");
    expect(onCreate).not.toHaveBeenCalled();

    await user.click(panel.getByRole("button", { name: "手动填写" }));
    expect(panel.getByRole("textbox", { name: "任务描述" })).toHaveValue("下周一预约牙医");
    expect(onCreate).not.toHaveBeenCalled();

    await user.type(panel.getByRole("textbox", { name: "任务标题" }), "预约牙医");
    await user.click(panel.getByRole("button", { name: "确认创建" }));
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ title: "预约牙医", description: "下周一预约牙医" }),
      expect.any(String),
    );
  });

  it("requires the original instruction before confirming an earlier draft", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(<TaskAssistantPanel accountId="account-1" open onClose={vi.fn()} onCreate={onCreate} onReload={vi.fn()} />);

    await generateExample(user);
    const instruction = screen.getByRole("textbox", { name: "任务指令" });
    const title = screen.getByRole("textbox", { name: "任务标题" });
    const confirm = screen.getByRole("button", { name: "确认创建" });
    await user.clear(title);
    await user.type(title, "交项目报告终稿");

    await user.clear(instruction);
    await user.type(instruction, "周一预约牙医，周三做体检");
    fetchTaskDraft.mockResolvedValueOnce(Response.json({ kind: "clarify", reason: "multiple_tasks" }));
    await user.click(screen.getByRole("button", { name: "生成草稿" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("请一次描述一条要创建的任务。");
    expect(confirm).toBeDisabled();
    expect(title).toHaveValue("交项目报告终稿");
    expect(onCreate).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "恢复原指令" }));
    await user.click(screen.getByRole("button", { name: "生成草稿" }));

    expect(confirm).toBeEnabled();
    expect(title).toHaveValue("交项目报告终稿");

    fetchTaskDraft.mockRejectedValueOnce(new Error("network unavailable"));
    await user.click(screen.getByRole("button", { name: "生成草稿" }));
    await user.click(await screen.findByRole("button", { name: "手动填写" }));
    expect(title).toHaveValue("交项目报告终稿");
    expect(screen.getByRole("textbox", { name: "任务描述" })).toHaveValue(instruction.getAttribute("placeholder"));
  });

  it("aborts an earlier generation and keeps the newer draft after a late response", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    let finishFirstRequest!: (response: Response) => void;
    fetchTaskDraft.mockImplementationOnce(() => new Promise<Response>((resolve) => (finishFirstRequest = resolve)));
    fetchTaskDraft.mockResolvedValueOnce(
      Response.json({
        kind: "draft",
        draft: { title: "预约牙医", dueDate: null, priority: "medium" },
        notices: ["请核对截止日期。"],
      }),
    );
    render(<TaskAssistantPanel accountId="account-1" open onClose={vi.fn()} onCreate={onCreate} onReload={vi.fn()} />);

    const instruction = screen.getByRole("textbox", { name: "任务指令" });
    await user.click(screen.getByRole("button", { name: "使用示例" }));
    expect(fetchTaskDraft).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "生成草稿" }));
    expect(screen.getByRole("status")).toHaveTextContent("正在生成草稿");
    const firstSignal = fetchTaskDraft.mock.calls[0]?.[1]?.signal;

    await user.clear(instruction);
    await user.type(instruction, "预约牙医");
    expect(firstSignal?.aborted).toBe(true);
    await user.click(screen.getByRole("button", { name: "生成草稿" }));

    const title = await screen.findByRole("textbox", { name: "任务标题" });
    expect(title).toHaveValue("预约牙医");
    expect(screen.getByText("请核对截止日期。")).toBeInTheDocument();
    await act(async () => finishFirstRequest(Response.json(exampleDraft)));
    expect(title).toHaveValue("预约牙医");
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("lets a draft finish generating while the panel is collapsed", async () => {
    const user = userEvent.setup();
    let finishRequest!: (response: Response) => void;
    fetchTaskDraft.mockImplementationOnce(() => new Promise<Response>((resolve) => (finishRequest = resolve)));
    const callbacks = { onClose: vi.fn(), onCreate: vi.fn(), onReload: vi.fn() };
    const { rerender } = render(<TaskAssistantPanel accountId="account-1" open {...callbacks} />);
    await user.click(screen.getByRole("button", { name: "使用示例" }));
    await user.click(screen.getByRole("button", { name: "生成草稿" }));

    rerender(<TaskAssistantPanel accountId="account-1" open={false} {...callbacks} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => finishRequest(Response.json(exampleDraft)));
    rerender(<TaskAssistantPanel accountId="account-1" open {...callbacks} />);

    expect(await screen.findByRole("textbox", { name: "任务标题" })).toHaveValue("交项目报告");
    expect(callbacks.onCreate).not.toHaveBeenCalled();
  });

  it("sends one creation while confirmation is pending", async () => {
    const user = userEvent.setup();
    let finishCreation!: (id: string) => void;
    const onCreate = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finishCreation = resolve;
        }),
    );
    const onReload = vi.fn().mockResolvedValue(true);
    render(<TaskAssistantPanel accountId="account-1" open onClose={vi.fn()} onCreate={onCreate} onReload={onReload} />);

    await generateExample(user);
    const confirm = screen.getByRole("button", { name: "确认创建" });
    await user.dblClick(confirm);

    expect(screen.queryByRole("button", { name: "确认创建" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重新核对" })).not.toBeInTheDocument();
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onReload).not.toHaveBeenCalled();

    await act(async () => finishCreation("task-1"));
    expect(await screen.findByRole("link", { name: "查看任务" })).toHaveAttribute("href", "/tasks/task-1");
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("offers to reload the list after creation without submitting the task again", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockResolvedValue("task-1");
    const onReload = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<TaskAssistantPanel accountId="account-1" open onClose={vi.fn()} onCreate={onCreate} onReload={onReload} />);

    await generateExample(user);
    await user.click(screen.getByRole("button", { name: "确认创建" }));

    expect(await screen.findByRole("link", { name: "查看任务" })).toHaveAttribute("href", "/tasks/task-1");
    expect(screen.queryByRole("button", { name: "确认创建" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "重新加载列表" }));

    expect(onReload).toHaveBeenCalledTimes(2);
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "重新加载列表" })).not.toBeInTheDocument();
  });

  it("recovers frozen edits after a lost response and retries with the original key after remount", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockRejectedValueOnce(new Error("保存失败")).mockResolvedValueOnce("task-1");
    const onReload = vi.fn().mockResolvedValue(true);
    const callbacks = { onClose: vi.fn(), onCreate, onReload };
    const panel = render(<TaskAssistantPanel accountId="account-1" open {...callbacks} />);

    await generateExample(user);
    const title = screen.getByRole("textbox", { name: "任务标题" });
    await user.clear(title);
    await user.type(title, "交项目报告终稿");
    await user.click(screen.getByRole("button", { name: "确认创建" }));

    expect(await screen.findByRole("status")).toHaveTextContent("保存结果待确认");
    expect(screen.queryByRole("textbox", { name: "任务标题" })).not.toBeInTheDocument();
    expect(onReload).not.toHaveBeenCalled();

    panel.unmount();
    render(<TaskAssistantPanel accountId="account-1" open {...callbacks} />);
    expect(screen.getByText("交项目报告终稿")).toBeInTheDocument();
    expect(onCreate).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "重新核对" }));
    expect(await screen.findByRole("link", { name: "查看任务" })).toBeInTheDocument();
    expect(onCreate.mock.calls[1]).toEqual(onCreate.mock.calls[0]);
    expect(readPendingTaskConfirmation("account-1")).toBeNull();
  });

  it("restores editing on a rejected first submission and assigns a new key after correction", async () => {
    const user = userEvent.setup();
    const onCreate = vi
      .fn()
      .mockRejectedValueOnce(new ApiRequestError("标题不符合要求", 400))
      .mockResolvedValueOnce("task-2");
    render(<TaskAssistantPanel accountId="account-1" open onClose={vi.fn()} onCreate={onCreate} onReload={vi.fn()} />);
    await generateExample(user);
    await user.click(screen.getByRole("button", { name: "确认创建" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("标题不符合要求");
    expect(readPendingTaskConfirmation("account-1")).toBeNull();
    await user.type(screen.getByRole("textbox", { name: "任务标题" }), "终稿");
    await user.click(screen.getByRole("button", { name: "确认创建" }));
    expect(onCreate.mock.calls[1][1]).not.toBe(onCreate.mock.calls[0][1]);
  });

  it("retains uncertain submissions across a rejected replay and offers details on a conflict", async () => {
    const user = userEvent.setup();
    const onCreate = vi
      .fn()
      .mockRejectedValueOnce(new Error("network"))
      .mockRejectedValueOnce(new ApiRequestError("请先登录", 401))
      .mockRejectedValueOnce(new ApiRequestError("任务内容已更改，请核对。", 409, "existing-task"));
    render(<TaskAssistantPanel accountId="account-1" open onClose={vi.fn()} onCreate={onCreate} onReload={vi.fn()} />);
    await generateExample(user);
    await user.click(screen.getByRole("button", { name: "确认创建" }));
    await user.click(screen.getByRole("button", { name: "重新核对" }));
    expect(readPendingTaskConfirmation("account-1")?.key).toBe(onCreate.mock.calls[0][1]);
    expect(screen.getByRole("status")).toHaveTextContent("请先登录");
    await user.click(screen.getByRole("button", { name: "重新核对" }));
    expect(await screen.findByRole("link", { name: "查看任务" })).toHaveAttribute("href", "/tasks/existing-task");
    expect(screen.queryByRole("button", { name: "重新核对" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "已核对，结束" }));
    expect(readPendingTaskConfirmation("account-1")).toBeNull();
  });

  it("can retry in memory when session storage and the native UUID API are unavailable", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("storage disabled");
      },
    });
    vi.stubGlobal("crypto", { getRandomValues: window.crypto.getRandomValues.bind(window.crypto) });
    const onCreate = vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce("saved-task");
    render(<TaskAssistantPanel accountId="account-1" open onClose={vi.fn()} onCreate={onCreate} onReload={vi.fn()} />);
    await generateExample(user);
    await user.click(screen.getByRole("button", { name: "确认创建" }));
    expect(readPendingTaskConfirmation("account-1")).toBeNull();
    await user.click(screen.getByRole("button", { name: "重新核对" }));
    expect(await screen.findByRole("link", { name: "查看任务" })).toBeInTheDocument();
    expect(onCreate.mock.calls[1]).toEqual(onCreate.mock.calls[0]);
    expect(onCreate.mock.calls[0][1]).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  });

  it("isolates pending confirmations and drops a late callback after switching accounts", async () => {
    const user = userEvent.setup();
    let finish!: (id: string) => void;
    const first = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    const second = vi.fn().mockRejectedValue(new Error("network"));
    const onReload = vi.fn();
    const panel = render(
      <TaskAssistantPanel key="one" accountId="one" open onClose={vi.fn()} onCreate={first} onReload={onReload} />,
    );
    await generateExample(user);
    await user.click(screen.getByRole("button", { name: "确认创建" }));
    panel.rerender(
      <TaskAssistantPanel key="two" accountId="two" open onClose={vi.fn()} onCreate={second} onReload={onReload} />,
    );
    expect(screen.queryByRole("button", { name: "重新核对" })).not.toBeInTheDocument();
    await generateExample(user);
    await user.click(screen.getByRole("button", { name: "确认创建" }));
    await act(async () => finish("first-task"));
    expect(readPendingTaskConfirmation("two")?.key).toBe(second.mock.calls[0][1]);
    expect(onReload).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "查看任务" })).not.toBeInTheDocument();
  });
});

async function generateExample(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "使用示例" }));
  await user.click(screen.getByRole("button", { name: "生成草稿" }));
  await screen.findByRole("textbox", { name: "任务标题" });
}
