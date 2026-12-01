// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { StatsToolbar } from "@/features/stats/components/stats-client";

describe("StatsToolbar", () => {
  it("保留页面标题及范围切换，正文负责显示统计数据", async () => {
    const onRangeChange = vi.fn();
    render(<StatsToolbar range="week" scopeLabel="2026/11/30–12/06" onRangeChange={onRangeChange} />);

    const toolbar = screen.getByRole("banner", { name: "统计" });
    expect(within(toolbar).getByRole("heading", { name: "统计", level: 1 })).toBeInTheDocument();
    expect(within(toolbar).getByText("2026/11/30–12/06")).toBeVisible();
    const scope = within(toolbar).getByRole("combobox", { name: "统计范围" });
    expect(scope).toHaveDisplayValue("本周");
    expect(within(toolbar).queryByRole("progressbar")).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole("img")).not.toBeInTheDocument();

    await userEvent.selectOptions(scope, "all");
    expect(onRangeChange).toHaveBeenCalledWith("all");
  });
});
