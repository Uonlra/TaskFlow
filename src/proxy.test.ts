import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { proxy } from "./proxy";
import { config } from "./proxy";
import { unstable_doesMiddlewareMatch as doesProxyMatch } from "next/experimental/testing/server";

vi.mock("@/shared/lib/appwrite/env", () => ({
  appwriteSessionCookieName: "taskflow-session",
  hasAppwriteAuthEnv: true,
}));

vi.stubEnv("DESKTOP_ALLOWED_ORIGINS", "http://tauri.localhost");

describe("proxy workspace access", () => {
  it.each(["/api/auth/me", "/api/tasks/sync", "/settings", "/settings/profile"])("保留 %s 的鉴权与跨域处理", (url) => {
    expect(doesProxyMatch({ config, nextConfig: {}, url })).toBe(true);
  });
  it.each(["/dashboard", "/tasks", "/calendar", "/stats", "/product", "/_next/static/app.js"])(
    "不为 %s 额外执行前置函数",
    (url) => {
      expect(doesProxyMatch({ config, nextConfig: {}, url })).toBe(false);
    },
  );
  it.each(["/dashboard", "/tasks", "/tasks/task-1", "/calendar", "/stats"])("允许访客访问 %s", (pathname) => {
    const response = proxy(new NextRequest(`http://localhost${pathname}`));

    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("未登录访问设置页时跳转登录", () => {
    const response = proxy(new NextRequest("http://localhost/settings"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost/login");
  });

  it("本地访客进入助手设置时登录页保留原地址", () => {
    const request = new NextRequest("http://127.0.0.1:3100/settings?section=assistant", {
      headers: { host: "127.0.0.1:3100" },
    });
    expect(proxy(request).headers.get("location")).toBe("http://127.0.0.1:3100/login");
  });

  it("未登录访问云端任务接口时返回 401", async () => {
    const response = proxy(new NextRequest("http://localhost/api/tasks"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ message: "请先登录后再执行此操作。" });
  });

  it("持有会话时允许访问受保护页面", () => {
    const response = proxy(
      new NextRequest("http://localhost/settings", {
        headers: { cookie: "taskflow-session=session-secret" },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("处理桌面端 API 预检请求", () => {
    const response = proxy(
      new NextRequest("http://localhost/api/auth/me", {
        method: "OPTIONS",
        headers: { origin: "http://tauri.localhost" },
      }),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("http://tauri.localhost");
  });

  it("允许桌面端读取实际认证接口响应", () => {
    const response = proxy(
      new NextRequest("http://localhost/api/auth/login", {
        method: "POST",
        headers: { origin: "app://taskflow" },
      }),
    );

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("access-control-allow-origin")).toBe("app://taskflow");
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it.each(["127.0.0.1", "[::1]", "localhost"])("允许通过 %s 打开的助手发起同源写请求", (address) => {
    const host = address + ":3100";
    const origin = "http://" + host;
    const request = new NextRequest(origin + "/api/assistant-chat/session", {
      method: "PUT",
      headers: { host, origin },
    });
    expect(proxy(request).headers.get("x-middleware-next")).toBe("1");
  });

  it.each([
    "http://localhost:3100",
    "http://[::1]:3100",
    "http://127.0.0.1:3101",
    "https://127.0.0.1:3100",
    "http://127.0.0.1.example.org:3100",
    "null",
  ])("本地助手拒绝与实际来源不一致的写请求 %s", (origin) => {
    const request = new NextRequest("http://127.0.0.1:3100/api/assistant-chat", {
      method: "POST",
      headers: { host: "127.0.0.1:3100", origin },
    });
    expect(proxy(request).status).toBe(403);
  });

  it("线上请求不使用本地地址替换站点来源", () => {
    const request = new NextRequest("https://taskflow.example/api/assistant-chat", {
      method: "POST",
      headers: { host: "127.0.0.1", origin: "https://127.0.0.1" },
    });
    expect(proxy(request).status).toBe(403);
  });

  it("拒绝其他来源使用跨站 Cookie 提交写请求", async () => {
    const response = proxy(
      new NextRequest("https://taskflow.example/api/tasks", {
        method: "POST",
        headers: { origin: "https://evil.example", cookie: "taskflow-session=session-secret" },
      }),
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ message: "请求来源不受信任。" });
  });
});
