// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { AuthActionGateProvider } from "@/features/auth/components/auth-action-gate";

vi.mock("@/features/auth/providers/auth-provider", () => ({
  useAuth: () => ({ isAuthenticated: false }),
}));

it("访客点击受限操作时阻止原操作并保留登录返回路径", async () => {
  const user = userEvent.setup();
  const onEdit = vi.fn();
  const originalPath = window.location.pathname + window.location.search;
  window.history.replaceState(null, "", "/settings?section=profile");

  try {
    render(
      <AuthActionGateProvider>
        <button type="button" data-auth-required onClick={onEdit}>
          编辑账号
        </button>
      </AuthActionGateProvider>,
    );

    await user.click(screen.getByRole("button", { name: "编辑账号" }));

    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "登录后即可使用此功能" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "登录并继续" })).toHaveAttribute(
      "href",
      "/login?next=%2Fsettings%3Fsection%3Dprofile",
    );

    await user.click(screen.getByRole("button", { name: "关闭登录提醒" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  } finally {
    window.history.replaceState(null, "", originalPath);
  }
});
