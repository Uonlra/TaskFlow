// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { Task } from "@/features/tasks/types/task.types";

const mocks = vi.hoisted(() => ({
  user: { id: "user-1" } as { id: string } | null,
  taskState: {
    tasks: [] as Task[],
    hasLoadedTasks: false,
    isLoading: false,
    error: null as string | null,
    lastLoadedUserId: null as string | null,
    syncTasks: vi.fn(),
  },
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children: ReactNode; href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/features/auth/providers/auth-provider", () => ({
  useAuth: () => ({
    user: mocks.user,
    isLoading: false,
    isConfigured: true,
  }),
}));

vi.mock("@/features/tasks/store/task-store", () => ({
  useTaskStore: (selector: (state: typeof mocks.taskState) => unknown) => selector(mocks.taskState),
}));

import { SidebarTaskPulse } from "@/shared/components/layout/sidebar-task-pulse";

afterEach(() => {
  mocks.user = { id: "user-1" };
  mocks.taskState.syncTasks.mockReset();
  mocks.taskState.tasks = [];
  mocks.taskState.hasLoadedTasks = false;
  mocks.taskState.isLoading = false;
  mocks.taskState.error = null;
  mocks.taskState.lastLoadedUserId = null;
});

describe("SidebarTaskPulse", () => {
  it("不会为侧栏趋势额外拉取全部云端任务", () => {
    render(<SidebarTaskPulse />);

    expect(mocks.taskState.syncTasks).not.toHaveBeenCalled();

    expect(screen.getByText("--", { selector: "strong" })).toBeVisible();
    expect(screen.getByText("前往统计查看趋势")).toBeVisible();
  });

  it("本地工作区载入后才显示零项和水平趋势线", () => {
    mocks.user = null;
    const view = render(<SidebarTaskPulse />);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText("--")).toBeVisible();

    mocks.taskState.hasLoadedTasks = true;
    view.rerender(<SidebarTaskPulse />);
    expect(screen.getByText("0", { selector: "strong" })).toBeVisible();
    const chart = screen.getByRole("img");
    const points = chart.querySelector("polyline")!.getAttribute("points")!.split(" ");
    expect(points).toHaveLength(10);
    expect(new Set(points.map((point) => point.split(",")[1])).size).toBe(1);
  });

  it("统计已载入账号最近十天的完成任务", () => {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const older = new Date(today);
    older.setDate(today.getDate() - 10);
    const recent: Task = {
      id: "recent",
      title: "最近完成",
      description: "",
      status: "done",
      priority: "medium",
      tags: [],
      createdAt: today.toISOString(),
      completedAt: today.toISOString(),
    };
    mocks.taskState.tasks = [recent, { ...recent, id: "older", completedAt: older.toISOString() }];
    mocks.taskState.hasLoadedTasks = true;
    mocks.taskState.lastLoadedUserId = "user-1";
    render(<SidebarTaskPulse />);
    expect(screen.getByRole("link", { name: /最近 10 天完成 1 项/ })).toHaveAttribute("href", "/stats");
    expect(screen.getByRole("img").querySelector("title")).toHaveTextContent("完成 1 项");
  });

  it.each([{ isLoading: true }, { error: "无法加载任务" }, { lastLoadedUserId: "previous-owner" }])(
    "载入中、读取失败或账号切换时不显示计数 %o",
    (state) => {
      Object.assign(mocks.taskState, { hasLoadedTasks: true, lastLoadedUserId: "user-1" }, state);
      render(<SidebarTaskPulse />);
      expect(screen.getByText("--")).toBeVisible();
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
    },
  );
});
