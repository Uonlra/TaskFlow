import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST, PUT } from "@/app/api/auth/recovery/route";

const config = vi.hoisted(() => ({ enabled: true, siteUrl: "https://taskflow.example" }));

vi.mock("server-only", () => ({}));
vi.mock("@/shared/lib/appwrite/env", () => ({
  appwriteEndpoint: "https://appwrite.example/v1",
  appwriteProjectId: "project-1",
  appwriteApiKey: "test-admin-key",
  get hasAppwritePublicEnv() {
    return config.enabled;
  },
  get publicSiteUrl() {
    return config.siteUrl;
  },
}));

const fetchMock = vi.fn<typeof fetch>();
const token = { userId: "user-1", secret: "recovery-secret" };
const passwords = { password: "new-password", confirmPassword: "new-password" };

function recoveryRequest(method: "POST" | "PUT", body: unknown) {
  return new NextRequest("https://request-origin.example/api/auth/recovery", {
    method,
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

describe("password recovery API", () => {
  beforeEach(() => {
    config.enabled = true;
    config.siteUrl = "https://taskflow.example";
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("使用配置的重置页发送邮件，统一反馈已注册和未知邮箱", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ secret: "returned-secret" }, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ type: "user_not_found" }, { status: 404 }));

    const accepted = await POST(
      recoveryRequest("POST", { email: " person@example.com ", url: "https://untrusted.example" }),
    );
    const unknown = await POST(recoveryRequest("POST", { email: "unknown@example.com" }));

    expect(accepted.status).toBe(200);
    expect(unknown.status).toBe(200);
    const body = await accepted.json();
    expect(body).toEqual({ message: "如果该邮箱已注册，你会收到一封密码重置邮件。" });
    await expect(unknown.json()).resolves.toEqual(body);
    expect(fetchMock).toHaveBeenCalledWith(new URL("https://appwrite.example/v1/account/recovery"), {
      method: "POST",
      headers: expect.any(Headers),
      body: JSON.stringify({ email: "person@example.com", url: "https://taskflow.example/reset-password" }),
      cache: "no-store",
    });
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).has("X-Appwrite-Key")).toBe(false);
  });

  it("本地校验错误和缺少服务配置时不请求 Appwrite", async () => {
    const invalidEmail = await POST(recoveryRequest("POST", { email: "invalid" }));
    const passwordMismatch = await PUT(
      recoveryRequest("PUT", { ...token, ...passwords, confirmPassword: "different" }),
    );
    const missingToken = await PUT(recoveryRequest("PUT", passwords));
    config.enabled = false;
    const offline = await POST(recoveryRequest("POST", { email: "person@example.com" }));

    expect(invalidEmail.status).toBe(400);
    expect(passwordMismatch.status).toBe(400);
    await expect(passwordMismatch.json()).resolves.toEqual({ message: "两次输入的密码不一致。" });
    expect(missingToken.status).toBe(400);
    await expect(missingToken.json()).resolves.toMatchObject({ code: "invalid_recovery_link" });
    expect(offline.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("禁止为非本地 HTTP 地址生成重置链接", async () => {
    config.siteUrl = "http://taskflow.example";

    const response = await POST(recoveryRequest("POST", { email: "person@example.com" }));

    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("向 Appwrite 兑换重置令牌，重复兑换失败时提示重新申请", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ secret: token.secret }))
      .mockResolvedValueOnce(Response.json({ type: "user_invalid_token", message: token.secret }, { status: 401 }));

    const success = await PUT(recoveryRequest("PUT", { ...token, ...passwords }));
    const reused = await PUT(recoveryRequest("PUT", { ...token, ...passwords }));

    expect(success.status).toBe(200);
    await expect(success.json()).resolves.toEqual({ message: "密码已重置，请使用新密码登录。" });
    expect(reused.status).toBe(400);
    await expect(reused.json()).resolves.toEqual({
      code: "invalid_recovery_link",
      message: "重置链接无效、已过期或已使用，请重新申请。",
    });
    expect(fetchMock).toHaveBeenNthCalledWith(1, new URL("https://appwrite.example/v1/account/recovery"), {
      method: "PUT",
      headers: expect.any(Headers),
      body: JSON.stringify({ ...token, password: passwords.password }),
      cache: "no-store",
    });
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).has("X-Appwrite-Session")).toBe(false);
  });

  it("保留限流状态并隐藏 Appwrite 的服务错误细节", async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ message: "rate limit detail" }, { status: 429 }))
      .mockResolvedValueOnce(
        Response.json({ type: "general_route_not_found", message: "provider detail" }, { status: 404 }),
      );

    const payload = { email: "person@example.com" };
    const throttled = await POST(recoveryRequest("POST", payload));
    const unavailable = await POST(recoveryRequest("POST", payload));

    expect(throttled.status).toBe(429);
    await expect(throttled.json()).resolves.toEqual({ message: "操作过于频繁，请稍后再试。" });
    expect(unavailable.status).toBe(503);
    await expect(unavailable.json()).resolves.toEqual({ message: "暂时无法发送重置邮件，请稍后再试。" });
  });
});
