// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useRestoreTheme, useTheme } from "@/features/settings/hooks/use-theme";
import { AppearanceSettings } from "./appearance-settings";

const auth = vi.hoisted(() => ({ isAuthenticated: true, isLoading: false }));
vi.mock("@/features/auth/providers/auth-provider", () => ({ useAuth: () => auth }));

function Navigation() {
  useRestoreTheme();
  return <output aria-label="导航主题">{useTheme()}</output>;
}

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
  auth.isAuthenticated = true;
});

it("直接打开其他页面也恢复旧主题，切换时保留同一键内的其他偏好并更新导航", () => {
  window.localStorage.setItem("u-task-settings", JSON.stringify({ darkMode: true, taskSort: "优先级优先" }));
  const { rerender } = render(<Navigation />);
  expect(document.documentElement.dataset.theme).toBe("dark");
  rerender(
    <>
      <Navigation />
      <AppearanceSettings />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "浅色主题" }));
  expect(JSON.parse(window.localStorage.getItem("u-task-settings")!)).toEqual({
    darkMode: false,
    taskSort: "优先级优先",
  });
  expect(screen.getByLabelText("导航主题")).toHaveTextContent("light");
  window.localStorage.setItem("u-task-settings", JSON.stringify({ darkMode: true }));
  act(() => window.dispatchEvent(new StorageEvent("storage", { key: "u-task-settings" })));
  expect(screen.getByRole("button", { name: "深色主题" })).toHaveAttribute("aria-pressed", "true");
});

it("访客保留设备主题并得到返回外观页的登录链接", () => {
  auth.isAuthenticated = false;
  window.localStorage.setItem("u-task-settings", JSON.stringify({ darkMode: true }));
  render(
    <>
      <Navigation />
      <AppearanceSettings />
    </>,
  );
  expect(screen.getByRole("button", { name: "深色主题" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "浅色主题" }));
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(screen.getByRole("link", { name: "前往登录" })).toHaveAttribute(
    "href",
    "/login?next=%2Fsettings%3Fsection%3Dappearance",
  );
});
