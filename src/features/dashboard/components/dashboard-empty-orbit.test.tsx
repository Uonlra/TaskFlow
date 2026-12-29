// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { DashboardTaskPreview } from "@/features/tasks/utils/task-analytics";
import { DashboardEmptyOrbit } from "@/features/dashboard/components/dashboard-empty-orbit";

vi.mock("@/features/tasks/components/task-form-dialog", () => ({
  TaskFormDialog: ({ triggerLabel }: { triggerLabel?: string }) => (
    <button type="button">{triggerLabel ?? "新建任务"}</button>
  ),
}));

const task: DashboardTaskPreview = {
  id: "task-1",
  title: "整理项目方案",
  description: "补充方案细节",
  createdAt: "2026-09-25T08:00:00.000Z",
  status: "todo",
  priority: "high",
  dueDate: undefined,
  dueLabel: "无截止日期",
  tags: [],
};

const first = { ...task, id: "initial", title: "查看反馈" };
const defaultProps = {
  onPreviewTask: vi.fn(),
  onCreateTask: vi.fn<(values: TaskFormValues) => Promise<void>>(),
};

describe("DashboardEmptyOrbit", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({
        matches: false,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
    });
  });

  it("显示未完成任务节点和创建任务入口", () => {
    render(<DashboardEmptyOrbit {...defaultProps} tasks={[task]} />);

    expect(screen.getByRole("button", { name: "整理项目方案" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "整理项目方案" })).toHaveClass(
      "dashboard-empty-orbit__node--high",
      "dashboard-empty-orbit__node--todo",
    );
    expect(screen.getByRole("button", { name: /整理项目方案/ })).toHaveAttribute(
      "data-tooltip",
      "待开始 · 高优先级 · 无截止日期",
    );
    expect(screen.getByRole("button", { name: "创建任务" })).toBeInTheDocument();
    expect(screen.queryByText("空白空间")).not.toBeInTheDocument();
  });

  it("先选中并转到前景，再用最新的任务内容打开一次速览", () => {
    vi.useFakeTimers();
    const onPreviewTask = vi.fn();
    const props = { ...defaultProps, onPreviewTask };
    const { rerender } = render(<DashboardEmptyOrbit {...props} tasks={[first, task]} />);
    const node = screen.getByRole("button", { name: task.title });
    const space = screen.getByRole("group", { name: "三维任务轨道" });
    const initial = node.style.transform;
    fireEvent.click(node);
    expect(node).toHaveAttribute("aria-pressed", "true");
    expect(space).toHaveAttribute("data-focusing");
    act(() => vi.advanceTimersByTime(200));
    expect(node.style.transform).not.toEqual(initial);
    expect(onPreviewTask).not.toHaveBeenCalled();
    const updated = { ...task, title: "方案第二版" };
    rerender(<DashboardEmptyOrbit {...props} tasks={[first, updated]} />);
    act(() => vi.advanceTimersByTime(500));
    expect(space).not.toHaveAttribute("data-focusing");
    expect(Number(node.style.getPropertyValue("--orbit-depth"))).toBe(1);
    expect(onPreviewTask).toHaveBeenCalledExactlyOnceWith(updated);
    fireEvent.click(node);
    expect(onPreviewTask).toHaveBeenCalledTimes(2);
  });

  it("转动中插入新任务，会跟随原先选中的任务到新位置", () => {
    vi.useFakeTimers();
    const onPreviewTask = vi.fn();
    const props = { ...defaultProps, onPreviewTask };
    const { rerender } = render(<DashboardEmptyOrbit {...props} tasks={[first, task]} />);
    const node = screen.getByRole("button", { name: task.title });
    fireEvent.click(node);
    act(() => vi.advanceTimersByTime(160));
    const inserted = { ...task, id: "new", title: "新任务" };
    rerender(<DashboardEmptyOrbit {...props} tasks={[inserted, first, task]} />);
    act(() => vi.advanceTimersByTime(750));
    expect(node).toHaveAttribute("data-orbit-index", "2");
    expect(Number(node.style.getPropertyValue("--orbit-depth"))).toBe(1);
    expect(onPreviewTask).toHaveBeenCalledExactlyOnceWith(task);
  });

  it("改选任务时只有新目标会打开速览，Esc 中断后不会延迟弹出", () => {
    vi.useFakeTimers();
    const onPreviewTask = vi.fn();
    const second = { ...task, id: "b", title: "复核方案" };
    render(<DashboardEmptyOrbit {...defaultProps} onPreviewTask={onPreviewTask} tasks={[first, task, second]} />);
    const a = screen.getByRole("button", { name: task.title });
    const b = screen.getByRole("button", { name: second.title });
    fireEvent.click(a);
    act(() => vi.advanceTimersByTime(80));
    fireEvent.click(b);
    act(() => vi.advanceTimersByTime(800));
    expect(a).toHaveAttribute("aria-pressed", "false");
    expect(b).toHaveAttribute("aria-pressed", "true");
    expect(onPreviewTask).toHaveBeenCalledExactlyOnceWith(second);
    fireEvent.click(a);
    act(() => vi.advanceTimersByTime(96));
    fireEvent.keyDown(a, { key: "Escape" });
    act(() => vi.advanceTimersByTime(800));
    expect(a).toHaveAttribute("data-front");
    expect(a.closest("[data-focusing]")).toBeNull();
    expect(a).toHaveAttribute("aria-pressed", "false");
    expect(onPreviewTask).toHaveBeenCalledOnce();
  });

  it("转动途中移除卡片或离开页面都不会打开过时的速览", () => {
    vi.useFakeTimers();
    const onPreviewTask = vi.fn();
    const props = { ...defaultProps, onPreviewTask };
    const { rerender, unmount } = render(<DashboardEmptyOrbit {...props} tasks={[first, task]} />);
    fireEvent.click(screen.getByRole("button", { name: task.title }));
    act(() => vi.advanceTimersByTime(100));
    rerender(<DashboardEmptyOrbit {...props} tasks={[]} />);
    act(() => vi.advanceTimersByTime(800));
    expect(screen.getByRole("group", { name: "三维任务轨道" })).toHaveFocus();
    rerender(<DashboardEmptyOrbit {...props} tasks={[first, task]} />);
    fireEvent.click(screen.getByRole("button", { name: task.title }));
    unmount();
    act(() => vi.advanceTimersByTime(800));
    expect(onPreviewTask).not.toHaveBeenCalled();
  });

  it("删除正在转入的任务后，保留的单张卡片仍然居中", () => {
    vi.useFakeTimers();
    const onPreviewTask = vi.fn();
    const props = { ...defaultProps, onPreviewTask };
    const { rerender } = render(<DashboardEmptyOrbit {...props} tasks={[first, task]} />);
    fireEvent.click(screen.getByRole("button", { name: task.title }));
    act(() => vi.advanceTimersByTime(220));
    rerender(<DashboardEmptyOrbit {...props} tasks={[first]} />);
    act(() => vi.advanceTimersByTime(700));
    const remaining = screen.getByRole("button", { name: first.title });
    expect(remaining).toHaveAttribute("data-front");
    expect(Number(remaining.style.getPropertyValue("--orbit-depth"))).toBe(1);
    expect(onPreviewTask).not.toHaveBeenCalled();
  });

  it("浏览器接管纵向滚动时撤回本次拖动，随后可以点按卡片", async () => {
    const onPreviewTask = vi.fn();
    render(<DashboardEmptyOrbit {...defaultProps} onPreviewTask={onPreviewTask} tasks={[task]} />);
    const card = screen.getByRole("button", { name: task.title });
    const space = screen.getByRole("group", { name: "三维任务轨道" });
    const capture = vi.fn();
    Object.defineProperty(card, "setPointerCapture", { value: capture });
    Object.defineProperty(space, "clientWidth", { value: 1000 });
    const start = { pointerId: 12, pointerType: "touch", isPrimary: true, button: 0, clientX: 40, clientY: 80 };
    const initial = card.style.transform;
    fireEvent.pointerDown(card, start);
    fireEvent.pointerMove(card, { ...start, clientX: 60, clientY: 140 });
    expect(capture).toHaveBeenCalledWith(12);
    expect(space).toHaveClass("is-dragging");
    fireEvent.pointerCancel(card, start);
    expect(space).not.toHaveClass("is-dragging");
    expect(card.style.transform).toEqual(initial);
    fireEvent.pointerDown(card, start);
    fireEvent.pointerUp(card, start);
    fireEvent.click(card, { detail: 1 });
    await waitFor(() => expect(onPreviewTask).toHaveBeenCalledOnce(), { timeout: 1600 });
  });

  it("新工作区可浏览示例，不能对示例执行真实操作", () => {
    render(<DashboardEmptyOrbit {...defaultProps} tasks={[]} />);

    expect(screen.queryByRole("button", { name: "整理项目方案" })).not.toBeInTheDocument();
    expect(screen.getByText("示例预览")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "创建任务" })).toBeEnabled();
    expect(document.querySelector("[data-task-preview-id]")).toBeNull();
    expect(screen.getByText("整理方案")).toBeInTheDocument();
    expect(screen.getByText("准备会议")).toBeInTheDocument();
  });

  it("只拦截 Shift + 滚轮缩放，普通滚动与浏览器缩放照常工作", () => {
    render(<DashboardEmptyOrbit {...defaultProps} tasks={[task]} />);

    const space = screen.getByRole("group", { name: "三维任务轨道" });

    expect(fireEvent.wheel(space, { deltaY: -100 })).toBe(true);
    expect(fireEvent.wheel(space, { deltaY: -100, ctrlKey: true, shiftKey: true })).toBe(true);
    expect(screen.getByText("100%")).toBeInTheDocument();

    expect(fireEvent.wheel(space, { deltaY: -100, shiftKey: true })).toBe(false);
    expect(screen.getByText("110%")).toBeInTheDocument();
    fireEvent.wheel(space, { deltaX: 100, shiftKey: true });
    expect(screen.getByText("100%")).toBeInTheDocument();
  });

  it("用方向键和加减号调整视角，缩放有边界，Home 和重置按钮都能复位", async () => {
    const user = userEvent.setup();
    render(<DashboardEmptyOrbit {...defaultProps} tasks={[task]} />);
    const space = screen.getByRole("group", { name: "三维任务轨道" });
    const node = screen.getByRole("button", { name: task.title });
    const before = node.style.transform;
    space.focus();
    await user.keyboard("{ArrowLeft}{ArrowUp}+++");
    await waitFor(() => expect(node.style.transform).not.toEqual(before));
    expect(screen.getByRole("button", { name: "放大" })).toBeDisabled();
    expect(screen.getByText("120%")).toBeInTheDocument();
    await user.keyboard("{Home}");
    await waitFor(() => expect(node.style.transform).toEqual(before));
    await user.keyboard("---");
    expect(screen.getByRole("button", { name: "缩小" })).toBeDisabled();
    expect(screen.getByText("80%")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重置视角" }));
    expect(screen.getByText("100%")).toBeInTheDocument();
    await waitFor(() => expect(node.style.transform).toEqual(before));
  });

  it("能找到第九项任务，最后一项完成后自动回到有数据的分组", async () => {
    const user = userEvent.setup();
    const tasks = Array.from({ length: 9 }, (_, i) => ({ ...task, id: String(i), title: `任务 ${i + 1}` }));
    const { rerender } = render(<DashboardEmptyOrbit {...defaultProps} tasks={tasks} />);
    expect(screen.queryByRole("button", { name: "任务 9" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "下一组任务" }));
    expect(screen.getByText("2 / 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "任务 9" })).toBeInTheDocument();
    rerender(<DashboardEmptyOrbit {...defaultProps} tasks={tasks.slice(0, 8)} />);
    expect(screen.getByRole("button", { name: "任务 1" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "任务分组" })).not.toBeInTheDocument();
  });

  it("单项任务无需旋转，直接打开速览，不显示多余的切换按钮", () => {
    const onPreviewTask = vi.fn();
    render(<DashboardEmptyOrbit {...defaultProps} tasks={[task]} onPreviewTask={onPreviewTask} />);
    expect(screen.queryByRole("button", { name: "下一项任务" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: task.title }));
    expect(onPreviewTask).toHaveBeenCalledExactlyOnceWith(task);
  });

  it("切换焦点不会打开速览，键盘可以循环选择并打开当前任务", () => {
    vi.useFakeTimers();
    const onPreviewTask = vi.fn();
    const tasks = Array.from({ length: 6 }, (_, index) => ({ ...task, id: String(index), title: `任务 ${index + 1}` }));
    render(<DashboardEmptyOrbit {...defaultProps} tasks={tasks} onPreviewTask={onPreviewTask} />);
    const plane = screen.getByRole("group", { name: "三维任务轨道" });
    const node = (i: number) => screen.getByRole("button", { name: tasks[i].title });
    expect(node(0)).toHaveAttribute("data-front");
    expect(node(3)).toHaveAttribute("data-back");
    fireEvent.click(screen.getByRole("button", { name: "上一项任务" }));
    act(() => vi.advanceTimersByTime(600));
    expect(node(5)).toHaveAttribute("data-front");
    expect(node(0).tabIndex).toBe(-1);
    fireEvent.keyDown(plane, { key: "ArrowRight" });
    act(() => vi.advanceTimersByTime(600));
    expect(node(0)).toHaveAttribute("data-front");
    expect(node(0).tabIndex).toBe(0);
    expect(onPreviewTask).not.toHaveBeenCalled();
    fireEvent.keyDown(plane, { key: "Enter" });
    expect(onPreviewTask).toHaveBeenCalledExactlyOnceWith(tasks[0]);
  });

  it("全部完成的工作区不再显示示例任务", () => {
    render(<DashboardEmptyOrbit {...defaultProps} tasks={[{ ...task, status: "done" }]} />);
    expect(screen.getByText("全部完成")).toBeInTheDocument();
    expect(screen.queryByText("整理方案")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "创建任务" })).toBeEnabled();
  });

  it("在用户偏好减少动画时进入静态模式", () => {
    const matchMedia = vi.fn().mockReturnValue({
      matches: true,
      media: "(prefers-reduced-motion: reduce)",
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    });
    Object.defineProperty(window, "matchMedia", { configurable: true, value: matchMedia });

    render(<DashboardEmptyOrbit {...defaultProps} tasks={[task]} />);

    expect(document.querySelector(".dashboard-empty-orbit__space")).toHaveAttribute("data-render-mode", "static");
    expect(screen.queryByRole("button", { name: "暂停轨道动画" })).not.toBeInTheDocument();
  });

  it("可暂停、恢复轨道动画，键盘也能读取完整状态", async () => {
    const user = userEvent.setup();
    render(<DashboardEmptyOrbit {...defaultProps} tasks={[task]} />);

    const node = screen.getByRole("button", { name: "整理项目方案" });
    expect(node).toHaveAccessibleDescription("待开始 · 高优先级 · 无截止日期");
    const orbit = screen.getByRole("region", { name: "任务数据空间" });
    await user.click(screen.getByRole("button", { name: "暂停轨道动画" }));
    expect(orbit).toHaveAttribute("data-paused", "true");
    await user.click(screen.getByRole("button", { name: "播放轨道动画" }));
    expect(orbit).toHaveAttribute("data-paused", "false");
  });

  it("根据截止风险为任务节点增加视觉状态", () => {
    render(
      <DashboardEmptyOrbit
        {...defaultProps}
        tasks={[
          task,
          { ...task, id: "near-task", title: "准备发布", dueLabel: "今天到期" },
          { ...task, id: "future-task", title: "规划迭代", dueLabel: "3 天后到期" },
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: "整理项目方案" })).toHaveClass("dashboard-empty-orbit__node--due-none");
    expect(screen.getByRole("button", { name: "准备发布" })).toHaveClass("dashboard-empty-orbit__node--due-near");
    expect(screen.getByRole("button", { name: "规划迭代" })).toHaveClass("dashboard-empty-orbit__node--due-near");
  });

  it("支持选中任务节点并通过 Escape 清除选中状态", async () => {
    const user = userEvent.setup();
    render(<DashboardEmptyOrbit {...defaultProps} tasks={[{ ...task, dueLabel: "已逾期 2 天" }]} />);

    const node = screen.getByRole("button", { name: "整理项目方案" });
    await user.click(node);

    expect(node).toHaveClass("is-selected", "dashboard-empty-orbit__node--due-overdue");
    expect(node).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector(".dashboard-empty-orbit__space")).toHaveClass("is-selection-active");

    fireEvent.keyDown(window, { key: "Escape" });

    expect(node).not.toHaveClass("is-selected");
    expect(node).toHaveAttribute("aria-pressed", "false");
    expect(document.querySelector(".dashboard-empty-orbit__space")).not.toHaveClass("is-selection-active");
  });
});
