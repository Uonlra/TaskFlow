// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LoginForm } from "@/features/auth/components/login-form";

const mocks = vi.hoisted(() => {
  const applyAuthEnvelope = vi.fn();
  const migrateGuestTasksForAccount = vi.fn().mockResolvedValue(undefined);

  const useTaskStore = { getState: () => ({ migrateGuestTasksForAccount }) };

  return {
    applyAuthEnvelope,
    isDesktop: false,
    searchParams: new URLSearchParams(),
    migrateGuestTasksForAccount,
    useTaskStore,
  };
});

vi.mock("next/navigation", () => ({
  useSearchParams: () => mocks.searchParams,
}));

vi.mock("@/shared/hooks/use-desktop-runtime", () => ({
  useDesktopRuntime: () => mocks.isDesktop,
}));

vi.mock("@/shared/lib/api/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/lib/api/runtime")>()),
  apiBaseUrl: "https://taskflow.example",
}));

vi.mock("@/shared/lib/appwrite/env", () => ({
  hasAppwritePublicEnv: true,
}));

vi.mock("@/features/auth/providers/auth-provider", () => ({
  useAuth: () => ({
    applyAuthEnvelope: mocks.applyAuthEnvelope,
  }),
}));

vi.mock("@/features/tasks/store/task-store", () => ({
  useTaskStore: mocks.useTaskStore,
}));

vi.mock("@/features/auth/hooks/use-auth-account-lookup", () => ({
  useAuthAccountLookup: vi.fn(),
}));

function renderLoginForm() {
  return render(<LoginForm />);
}

describe("LoginForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isDesktop = false;
    mocks.searchParams.delete("reason");
  });

  it("网页和桌面端分别打开站内找回页和托管找回页", () => {
    const { rerender } = renderLoginForm();
    expect(screen.getByRole("link", { name: "忘记密码？" })).toHaveAttribute("href", "/forgot-password");

    mocks.isDesktop = true;
    rerender(<LoginForm />);

    const link = screen.getByRole("link", { name: "忘记密码？" });
    expect(link).toHaveAttribute("href", "https://taskflow.example/forgot-password");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("在密码重置后的登录页提示使用新密码", () => {
    mocks.searchParams.set("reason", "password-reset");

    renderLoginForm();

    expect(screen.getByText("密码已重置，请使用新密码登录。")).toBeInTheDocument();
  });

  it("空提交时显示邮箱和密码校验错误", async () => {
    const user = userEvent.setup();

    renderLoginForm();

    await user.click(screen.getByRole("button", { name: /^登录$/ }));

    expect(await screen.findByText("请输入有效的邮箱地址。")).toBeInTheDocument();

    expect(screen.getByText("密码至少需要 8 位。")).toBeInTheDocument();
  });

  it("登录接口失败时显示服务端错误信息", async () => {
    const user = userEvent.setup();

    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          message: "邮箱或密码不正确。",
        }),
        {
          status: 401,
          headers: {
            "Content-Type": "application/json",
          },
        },
      ),
    );

    renderLoginForm();

    const emailInput = screen.getByLabelText("邮箱");
    const passwordInput = screen.getByLabelText("密码");

    await user.type(emailInput, "demo@example.com");
    await user.type(passwordInput, "password123");

    await user.click(screen.getByRole("button", { name: /^登录$/ }));

    expect(await screen.findByText("邮箱或密码不正确。")).toBeInTheDocument();

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/auth/login",
      expect.objectContaining({
        method: "POST",
      }),
    );

    expect(screen.getByRole("alert")).toHaveTextContent("邮箱或密码不正确。");

    vi.restoreAllMocks();
  });

  it("为邮箱异步提示预留反馈空间，避免输入时布局跳动", () => {
    renderLoginForm();

    const emailField = screen.getByLabelText("邮箱").closest(".auth-field");
    const slot = emailField?.querySelector('[data-reserved="true"]');

    expect(slot).toBeInTheDocument();
    expect(slot).toBeEmptyDOMElement();
  });

  it("提交中按钮进入忙碌状态并保持禁用", async () => {
    const user = userEvent.setup();
    vi.spyOn(global, "fetch").mockImplementation(() => new Promise<Response>(() => undefined));

    renderLoginForm();

    await user.type(screen.getByLabelText("邮箱"), "demo@example.com");
    await user.type(screen.getByLabelText("密码"), "password123");
    await user.click(screen.getByRole("button", { name: /^登录$/ }));

    await waitFor(() => {
      const busyButton = screen.getByRole("button", { name: /正在登录/ });
      expect(busyButton).toHaveAttribute("aria-busy", "true");
      expect(busyButton).toBeDisabled();
    });

    vi.restoreAllMocks();
  });
});
