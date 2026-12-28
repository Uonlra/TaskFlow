// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RegisterForm } from "@/features/auth/components/register-form";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: mocks.replace,
    refresh: mocks.refresh,
  }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/shared/lib/appwrite/env", () => ({
  hasAppwritePublicEnv: true,
}));

vi.mock("@/features/auth/hooks/use-auth-account-lookup", () => ({
  useAuthAccountLookup: vi.fn(),
}));

function renderRegisterForm() {
  return render(<RegisterForm />);
}

describe("RegisterForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("空提交时显示注册字段校验错误", async () => {
    const user = userEvent.setup();

    renderRegisterForm();

    await user.click(screen.getByRole("button", { name: "创建账号" }));

    expect(await screen.findByText("昵称至少需要 2 个字符。")).toBeInTheDocument();
    expect(screen.getByText("请输入有效的邮箱地址。")).toBeInTheDocument();
    expect(screen.getByText("密码至少需要 8 位。")).toBeInTheDocument();
    expect(screen.getByText("请再次输入密码。")).toBeInTheDocument();
  });

  it("在密码交互后提供长度和一致性反馈", async () => {
    const user = userEvent.setup();

    renderRegisterForm();

    expect(screen.getByText("至少 8 个字符")).toBeInTheDocument();

    await user.click(screen.getByLabelText("密码"));
    expect(screen.getByText("至少 8 个字符")).toBeInTheDocument();

    await user.type(screen.getByLabelText("密码"), "password");
    expect(screen.getByText("密码强度：弱")).toBeInTheDocument();

    await user.type(screen.getByLabelText("确认密码"), "different");
    expect(screen.getByText("两次输入的密码不一致")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("确认密码"));
    await user.type(screen.getByLabelText("确认密码"), "password");
    expect(screen.getByText("两次密码一致")).toBeInTheDocument();
  });

  it("两次输入的开头一致时不提前报错，修改原密码后重新校验确认框", async () => {
    const user = userEvent.setup();
    renderRegisterForm();
    const password = screen.getByLabelText("密码");
    const confirmation = screen.getByLabelText("确认密码");
    await user.type(password, "password1");
    await user.type(confirmation, "pass");
    expect(screen.queryByText(/两次输入的密码不一致/)).not.toBeInTheDocument();
    await user.type(confirmation, "word2");
    expect(confirmation).toHaveAttribute("aria-invalid", "true");
    await user.click(screen.getByRole("button", { name: "创建账号" }));
    expect(await screen.findByText("两次输入的密码不一致。")).toBeInTheDocument();
    await user.clear(password);
    await user.type(password, "password2");
    expect(await screen.findByText("两次密码一致")).toBeInTheDocument();
    expect(confirmation).toHaveAttribute("aria-invalid", "false");
  });

  it("两个密码框各自控制显示状态，不互相影响", async () => {
    const user = userEvent.setup();
    renderRegisterForm();
    const password = screen.getByLabelText("密码");
    const confirmation = screen.getByLabelText("确认密码");
    const toggle = screen.getByRole("button", { name: "显示确认密码" });
    expect(toggle).toHaveAttribute("aria-controls", confirmation.id);
    await user.click(confirmation);
    await user.click(toggle);
    expect(confirmation).toHaveFocus();
    expect(confirmation).toHaveAttribute("type", "text");
    expect(password).toHaveAttribute("type", "password");
    expect(toggle).toHaveAccessibleName("隐藏确认密码");
    await user.click(toggle);
    expect(confirmation).toHaveAttribute("type", "password");
  });

  it("昵称首尾的空格不计入长度", async () => {
    const user = userEvent.setup();
    renderRegisterForm();
    await user.type(screen.getByLabelText("昵称"), " 林 ");
    await user.tab();
    expect(await screen.findByText("昵称至少需要 2 个字符。")).toBeInTheDocument();
  });

  it("提交去除首尾空格的昵称，接口失败后修改输入即清除旧提示", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: "该邮箱已注册。" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );

    renderRegisterForm();

    await user.type(screen.getByLabelText("昵称"), " 测试用户 ");
    await user.type(screen.getByLabelText("邮箱"), "demo@example.com");
    await user.type(screen.getByLabelText("密码"), "password123");
    await user.type(screen.getByLabelText("确认密码"), "password123");
    await user.click(screen.getByRole("button", { name: "创建账号" }));

    expect(await screen.findByText("该邮箱已注册。")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/register",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          name: "测试用户",
          email: "demo@example.com",
          password: "password123",
          confirmPassword: "password123",
        }),
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("该邮箱已注册。");
    await user.clear(screen.getByLabelText("邮箱"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("密码强度随内容更新，并渲染对应分段进度条", async () => {
    const user = userEvent.setup();

    renderRegisterForm();

    const password = screen.getByLabelText("密码");

    await user.type(password, "Abc12345");
    expect(screen.getByText("密码强度：一般")).toBeInTheDocument();
    expect(document.querySelector('.auth-strength[data-score="2"]')).toBeInTheDocument();

    await user.type(password, "!xyz");
    expect(screen.getByText("密码强度：强")).toBeInTheDocument();
    expect(document.querySelector('.auth-strength[data-score="3"]')).toBeInTheDocument();
  });

  it("为邮箱异步提示预留反馈空间，避免输入时布局跳动", () => {
    renderRegisterForm();

    const emailField = screen.getByLabelText("邮箱").closest(".auth-field");
    const slot = emailField?.querySelector('[data-reserved="true"]');

    expect(slot).toBeInTheDocument();
    expect(slot).toBeEmptyDOMElement();
  });

  it("提交中按钮进入忙碌状态并保持禁用", async () => {
    const user = userEvent.setup();
    vi.spyOn(global, "fetch").mockImplementation(() => new Promise<Response>(() => undefined));

    renderRegisterForm();

    await user.type(screen.getByLabelText("昵称"), "测试用户");
    await user.type(screen.getByLabelText("邮箱"), "demo@example.com");
    await user.type(screen.getByLabelText("密码"), "password123");
    await user.type(screen.getByLabelText("确认密码"), "password123");
    await user.click(screen.getByRole("button", { name: /^创建账号$/ }));

    await waitFor(() => {
      const busyButton = screen.getByRole("button", { name: /创建中/ });
      expect(busyButton).toHaveAttribute("aria-busy", "true");
      expect(busyButton).toBeDisabled();
    });

    vi.restoreAllMocks();
  });
});
