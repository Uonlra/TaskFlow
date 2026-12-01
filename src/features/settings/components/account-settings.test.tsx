// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AccountSettings } from "./account-settings";

const { auth, push, runtime } = vi.hoisted(() => ({
  auth: {
    user: { id: "p1", name: "林舟", email: "lin@example.com" },
    profile: { fullName: "林舟", avatarUrl: "" },
    isLoading: false,
    isProfileLoading: false,
    saveProfile: vi.fn(),
    signOut: vi.fn(),
  },
  push: vi.fn(),
  runtime: { desktop: false },
}));
vi.mock("@/features/auth/providers/auth-provider", () => ({ useAuth: () => auth }));
vi.mock("@/shared/providers/toast-provider", () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock("@/shared/hooks/use-desktop-runtime", () => ({ useDesktopRuntime: () => runtime.desktop }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

beforeEach(() => {
  vi.resetAllMocks();
  auth.profile.fullName = "林舟";
  runtime.desktop = false;
});

it("保存失败可重试，草稿回到原值或保存成功后禁用按钮", async () => {
  auth.saveProfile.mockRejectedValueOnce(new Error("服务暂不可用")).mockImplementationOnce(async (values) => {
    auth.profile = values;
    return values;
  });
  render(<AccountSettings />);
  const name = screen.getByRole("textbox", { name: "显示名称" });
  const save = screen.getByRole("button", { name: "保存资料" });
  expect(save).toBeDisabled();
  fireEvent.change(name, { target: { value: "林川" } });
  fireEvent.change(name, { target: { value: "林舟" } });
  expect(save).toBeDisabled();
  fireEvent.change(name, { target: { value: "林川" } });
  fireEvent.click(save);
  expect(await screen.findByText("服务暂不可用")).toBeInTheDocument();
  expect(name).toHaveValue("林川");
  fireEvent.click(save);
  expect(await screen.findByText("资料已保存")).toBeInTheDocument();
  expect(auth.saveProfile).toHaveBeenLastCalledWith({ fullName: "林川", avatarUrl: "" });
  expect(save).toBeDisabled();
});

it.each([
  [false, "/login"],
  [true, "/tasks"],
] as const)("退出后按运行端跳转 %s", async (desktop, expectedPath) => {
  runtime.desktop = desktop;
  render(<AccountSettings />);
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  await waitFor(() => expect(push).toHaveBeenCalledWith(expectedPath));
  expect(auth.signOut).toHaveBeenCalledTimes(1);
});
