// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TaskAssistantPanel } from "./task-assistant-panel";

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
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
    fetchTaskDraft.mockReset().mockImplementation(async () => Response.json(exampleDraft));
    vi.stubGlobal("fetch", fetchTaskDraft);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("preserves an arbitrary instruction for manual entry after a timeout", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockResolvedValue("task-1");
    fetchTaskDraft.mockResolvedValueOnce(Response.json({ message: "生成超时，请稍后重试。" }, { status: 504 }));
    render(
      <TaskAssistantPanel open onClose={vi.fn()} onCreate={onCreate} onReload={vi.fn().mockResolvedValue(true)} />,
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
    );
  });

  it("requires the original instruction before confirming an earlier draft", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(<TaskAssistantPanel open onClose={vi.fn()} onCreate={onCreate} onReload={vi.fn()} />);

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
    render(<TaskAssistantPanel open onClose={vi.fn()} onCreate={onCreate} onReload={vi.fn()} />);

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
    const { rerender } = render(<TaskAssistantPanel open {...callbacks} />);
    await user.click(screen.getByRole("button", { name: "使用示例" }));
    await user.click(screen.getByRole("button", { name: "生成草稿" }));

    rerender(<TaskAssistantPanel open={false} {...callbacks} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => finishRequest(Response.json(exampleDraft)));
    rerender(<TaskAssistantPanel open {...callbacks} />);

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
    render(<TaskAssistantPanel open onClose={vi.fn()} onCreate={onCreate} onReload={onReload} />);

    await generateExample(user);
    const confirm = screen.getByRole("button", { name: "确认创建" });
    await user.dblClick(confirm);

    expect(confirm).toBeDisabled();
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
    render(<TaskAssistantPanel open onClose={vi.fn()} onCreate={onCreate} onReload={onReload} />);

    await generateExample(user);
    await user.click(screen.getByRole("button", { name: "确认创建" }));

    expect(await screen.findByRole("link", { name: "查看任务" })).toHaveAttribute("href", "/tasks/task-1");
    expect(screen.queryByRole("button", { name: "确认创建" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "重新加载列表" }));

    expect(onReload).toHaveBeenCalledTimes(2);
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "重新加载列表" })).not.toBeInTheDocument();
  });

  it("keeps draft edits after a failed save and supports retrying them", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockRejectedValueOnce(new Error("保存失败")).mockResolvedValueOnce("task-1");
    const onReload = vi.fn().mockResolvedValue(true);
    render(<TaskAssistantPanel open onClose={vi.fn()} onCreate={onCreate} onReload={onReload} />);

    await generateExample(user);
    const title = screen.getByRole("textbox", { name: "任务标题" });
    await user.clear(title);
    await user.type(title, "交项目报告终稿");
    await user.click(screen.getByRole("button", { name: "确认创建" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("保存失败");
    expect(title).toHaveValue("交项目报告终稿");
    expect(onReload).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "确认创建" }));
    expect(await screen.findByRole("link", { name: "查看任务" })).toBeInTheDocument();
    expect(onCreate).toHaveBeenNthCalledWith(2, expect.objectContaining({ title: "交项目报告终稿" }));
  });
});

async function generateExample(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "使用示例" }));
  await user.click(screen.getByRole("button", { name: "生成草稿" }));
  await screen.findByRole("textbox", { name: "任务标题" });
}
