import { describe, expect, it } from "vitest";

import { getWorkspaceErrorMessage } from "@/features/auth/utils/workspace-state";

describe("getWorkspaceErrorMessage", () => {
  it("does not expose an authentication gate inside a feature page", () => {
    expect(getWorkspaceErrorMessage(new Error("请先登录后再查看总览。"), "总览数据暂时无法加载，请稍后重试。")).toBe(
      "总览数据暂时无法加载，请稍后重试。",
    );
  });

  it("keeps non-authentication errors actionable", () => {
    expect(getWorkspaceErrorMessage(new Error("网络连接失败。"), "通用错误")).toBe("网络连接失败。");
  });
});
