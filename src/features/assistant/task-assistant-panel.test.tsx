// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TaskAssistantPanel } from "./task-assistant-panel";

describe("TaskAssistantPanel", () => {
  beforeAll(() => {
    // jsdom exposes the dialog element but does not implement its modal behavior.
    HTMLDialogElement.prototype.showModal ??= function () {
      this.open = true;
    };
  });

  beforeEach(() => {
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("preserves unsupported input without turning it into the example task", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(<TaskAssistantPanel open onClose={vi.fn()} onCreate={onCreate} onReload={vi.fn()} />);

    const panel = within(screen.getByRole("dialog", { name: "AI 助手" }));
    const instruction = panel.getByRole("textbox", { name: "任务指令" });
    await user.type(instruction, "下周一预约牙医");
    await user.click(panel.getByRole("button", { name: "生成草稿" }));

    expect(await panel.findByRole("alert")).toHaveTextContent(/示例/);
    expect(instruction).toHaveValue("下周一预约牙医");
    expect(panel.queryByRole("textbox", { name: "任务标题" })).not.toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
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
    await user.type(instruction, "下周一预约牙医");
    await user.click(screen.getByRole("button", { name: "生成草稿" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/示例/);
    expect(confirm).toBeDisabled();
    expect(title).toHaveValue("交项目报告终稿");
    expect(onCreate).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "恢复原指令" }));
    await user.click(screen.getByRole("button", { name: "生成草稿" }));

    expect(confirm).toBeEnabled();
    expect(title).toHaveValue("交项目报告终稿");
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
