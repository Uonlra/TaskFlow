"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { ApiRequestError, requestJson } from "@/shared/lib/api/client";

const endpoint = "/api/assistant-chat/deepseek-key";
type KeyStatus = { configured: boolean };

export function DeepSeekSettings({ accountId, returnHref }: { accountId: string; returnHref?: string }) {
  const inputId = useId();
  const [status, setStatus] = useState<KeyStatus>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"saving" | "deleting">();
  const [attempt, setAttempt] = useState(0);
  const updateController = useRef<AbortController | null>(null);

  useEffect(() => () => updateController.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    void requestJson<KeyStatus>(endpoint, {
      headers: { "X-TaskFlow-Account-Id": accountId },
      cache: "no-store",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
    })
      .then((value) => {
        if (!controller.signal.aborted) setStatus(value);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof ApiRequestError ? cause.message : "暂时无法读取 DeepSeek 密钥设置。");
        }
      });
    return () => controller.abort();
  }, [accountId, attempt]);

  async function updateKey(method: "PUT" | "DELETE", apiKey?: string) {
    if (updateController.current) return;
    const controller = new AbortController();
    updateController.current = controller;
    setBusy(method === "PUT" ? "saving" : "deleting");
    setError("");
    try {
      const next = await requestJson<KeyStatus>(endpoint, {
        method,
        headers: { "X-TaskFlow-Account-Id": accountId },
        body: method === "PUT" ? { apiKey } : undefined,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      });
      if (controller.signal.aborted) return;
      setStatus(next);
      // Load the conversation with fresh server-side Key status.
      if (method === "PUT" && next.configured && returnHref) window.location.replace(returnHref);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof ApiRequestError ? cause.message : "密钥更新暂未确认，可重试。");
      }
    } finally {
      updateController.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  return (
    <section className="settings-card" aria-label="DeepSeek 密钥">
      <h2>DeepSeek</h2>
      <p>助手使用此账号的 API Key 请求 DeepSeek，模型费用由你的 DeepSeek 账户承担。</p>
      <p>
        <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">
          前往 DeepSeek 获取 API Key
        </a>
      </p>
      {status ? (
        <>
          <p role="status">{status.configured ? "API Key 已保存" : "尚未配置 API Key"}</p>
          <form
            className="settings-deepseek-form"
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              if (busy) return;
              const form = event.currentTarget;
              const key = new FormData(form).get("apiKey");
              if (typeof key !== "string" || !key.trim()) {
                setError("请输入 DeepSeek API Key。");
                return;
              }
              form.reset();
              void updateKey("PUT", key);
            }}
          >
            <label htmlFor={inputId}>{status.configured ? "新的 DeepSeek API Key" : "DeepSeek API Key"}</label>
            <input
              id={inputId}
              type="password"
              name="apiKey"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              required
              maxLength={256}
              disabled={Boolean(busy)}
            />
            <div className="settings-actions">
              <button type="submit" className="settings-button is-primary" disabled={Boolean(busy)}>
                {busy === "saving" ? "正在验证并保存…" : "测试连接并保存"}
              </button>
              {status.configured && (
                <>
                  <button
                    type="button"
                    className="settings-button"
                    disabled={Boolean(busy)}
                    onClick={() => void updateKey("DELETE")}
                  >
                    {busy === "deleting" ? "正在删除…" : "删除 API Key"}
                  </button>
                  <Link href="/assistant" className="settings-button" prefetch={false}>
                    打开 AI 助手
                  </Link>
                </>
              )}
            </div>
          </form>
        </>
      ) : error ? (
        <button
          type="button"
          className="settings-button"
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          重新读取设置
        </button>
      ) : (
        <p role="status">正在读取密钥设置…</p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
