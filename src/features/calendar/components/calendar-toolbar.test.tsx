// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CalendarToolbar } from "./calendar-schedule";

describe("CalendarToolbar", () => {
  it("展示连续七天，并保留跨年范围和周导航", async () => {
    const week = vi.fn(),
      today = vi.fn(),
      user = userEvent.setup();
    render(<CalendarToolbar start={new Date(2026, 11, 29)} onWeek={week} onToday={today} />);
    expect(screen.getByRole("banner", { name: "日历" })).toBeInTheDocument();
    expect(screen.getByLabelText("2026-12-29 至 2027-01-04")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "上一周" }));
    await user.click(screen.getByRole("button", { name: "下一周" }));
    await user.click(screen.getByRole("button", { name: "今天" }));
    expect(week.mock.calls).toEqual([[-1], [1]]);
    expect(today).toHaveBeenCalledOnce();
  });
});
