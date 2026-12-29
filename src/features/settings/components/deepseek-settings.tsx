"use client";

import { ArrowLeft, CheckCircle2, ExternalLink, Eye, EyeOff, KeyRound, LockKeyhole, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {
  assistantErrors,
  readAssistantErrorCode,
  type AssistantErrorCode,
} from "@/features/assistant-chat/assistant-errors";
import { AssistantRecoveryLink } from "@/features/assistant-chat/assistant-recovery-link";
import { assistantReturnQuery } from "@/features/assistant-chat/assistant-navigation";
import { useKeyStatusChannel } from "@/features/assistant-chat/deepseek-key-events";
import { ApiRequestError, requestJson } from "@/shared/lib/api/client";

const endpoint = "/api/assistant-chat/deepseek-key";
type KeyStatus = { configured: boolean };

function settingsError(cause: unknown) {
  if (cause instanceof ApiRequestError) {
    const code = readAssistantErrorCode(cause.code);
    return { message: code ? assistantErrors[code] : "暂时无法完成密钥操作，请稍后重试。", code };
  }
  return { message: assistantErrors.connection_interrupted, code: "connection_interrupted" as const };
}

export function DeepSeekSettings({ accountId, returnHref }: { accountId: string; returnHref?: string }) {
  const inputId = useId();
  const [status, setStatus] = useState<KeyStatus>();
  const [error, setError] = useState<{ message: string; code?: AssistantErrorCode }>();
  const [busy, setBusy] = useState<"saving" | "deleting">();
  const [visible, setVisible] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [result, setResult] = useState<"saved" | "deleted" | "changed">();
  const deleteButton = useRef<HTMLButtonElement>(null);
  const [read, setRead] = useState<{ changed: boolean } | null>({ changed: false });
  const [readFailed, setReadFailed] = useState(false);
  const disabled = Boolean(busy || read || readFailed);
  const updateController = useRef<AbortController | null>(null);
  const notifyKeyStatusChanged = useKeyStatusChannel(accountId, () => {
    setVisible(false);
    setConfirmDelete(false);
    setError(undefined);
    setResult(undefined);
    setReadFailed(false);
    setRead({ changed: true });
  });
  const settingsHref = `/settings?${new URLSearchParams({
    section: "assistant",
    ...(returnHref && { [assistantReturnQuery]: returnHref }),
  })}`;

  useEffect(() => () => updateController.current?.abort(), []);

  useEffect(() => {
    // Wait for a local save to settle before checking a concurrent change.
    if (!read || busy) return;
    const controller = new AbortController();
    void requestJson<KeyStatus>(endpoint, {
      headers: { "X-TaskFlow-Account-Id": accountId },
      cache: "no-store",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
    })
      .then((value) => {
        if (controller.signal.aborted) return;
        setStatus(value);
        if (read.changed) setResult("changed");
        setRead(null);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(settingsError(cause));
          setReadFailed(true);
          setRead(null);
        }
      });
    return () => controller.abort();
  }, [accountId, read, busy]);

  async function updateKey(method: "PUT" | "DELETE", apiKey?: string, form?: HTMLFormElement) {
    if (updateController.current || disabled) return;
    const controller = new AbortController();
    updateController.current = controller;
    setResult(undefined);
    setVisible(false);
    setBusy(method === "PUT" ? "saving" : "deleting");
    setError(undefined);
    try {
      const next = await requestJson<KeyStatus>(endpoint, {
        method,
        headers: { "X-TaskFlow-Account-Id": accountId },
        body: method === "PUT" ? { apiKey } : undefined,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      });
      if (controller.signal.aborted) return;
      form?.reset();
      setStatus(next);
      setResult(method === "PUT" ? "saved" : "deleted");
      setConfirmDelete(false);
      notifyKeyStatusChanged();
      // Load the conversation with fresh server-side Key status.
      if (method === "PUT" && next.configured && returnHref) window.location.replace(returnHref);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setConfirmDelete(false);
        setError(settingsError(cause));
      }
    } finally {
      updateController.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  function cancelDelete() {
    setConfirmDelete(false);
    requestAnimationFrame(() => deleteButton.current?.focus());
  }

  return (
    <section className="settings-card settings-deepseek" aria-label="DeepSeek 密钥">
      <header>
        <h3>
          <KeyRound size={18} aria-hidden /> DeepSeek
        </h3>
        {status && !read && !readFailed && (
          <span role="status" data-configured={status.configured} className="settings-badge">
            {status.configured && <CheckCircle2 size={14} aria-hidden />}
            {result === "saved"
              ? "已验证并保存"
              : result === "deleted"
                ? "已删除 API Key"
                : status.configured
                  ? "API Key 已保存"
                  : "尚未配置 API Key"}
          </span>
        )}
      </header>
      <p>用你自己的 DeepSeek API Key 发送消息，费用由你的 DeepSeek 账户承担。</p>
      {read && <p role="status">正在读取密钥设置…</p>}
      {result === "changed" && <p role="status">其他页面已更新密钥设置，请核对后再操作。</p>}
      {status && (
        <form
          className="settings-deepseek-form"
          method="post"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled || confirmDelete) return;
            const form = event.currentTarget;
            const key = new FormData(form).get("apiKey");
            if (typeof key !== "string" || !key.trim()) {
              setError({ message: "请输入 DeepSeek API Key。" });
              return;
            }
            void updateKey("PUT", key.trim(), form);
          }}
        >
          <div className="settings-key-label">
            <label htmlFor={inputId}>{status.configured ? "新的 DeepSeek API Key" : "DeepSeek API Key"}</label>
            <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">
              获取 API Key <ExternalLink size={13} aria-hidden />
            </a>
          </div>
          <div className="settings-key-input">
            <input
              id={inputId}
              type={visible ? "text" : "password"}
              name="apiKey"
              placeholder={status.configured ? "输入新 Key 以替换当前配置" : "粘贴你的 DeepSeek API Key"}
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              required
              maxLength={256}
              disabled={Boolean(busy) || confirmDelete}
              aria-describedby={`${inputId}-help`}
              aria-invalid={error?.code === "key_invalid" || error?.code === "key_input_invalid"}
              onChange={() => {
                if (!readFailed) setError(undefined);
                setResult(undefined);
              }}
            />
            <button
              type="button"
              aria-label={visible ? "隐藏输入的密钥" : "显示输入的密钥"}
              aria-pressed={visible}
              disabled={Boolean(busy) || confirmDelete}
              onClick={() => setVisible(!visible)}
            >
              {visible ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
          <p id={`${inputId}-help`} className="settings-key-help">
            <LockKeyhole size={14} aria-hidden />
            <span>
              密钥按账号加密保存，保存后无法在这里查看。{status.configured && "新 Key 通过验证后才会替换原 Key。"}
            </span>
          </p>
          {confirmDelete ? (
            <div
              role="alertdialog"
              aria-labelledby={`${inputId}-delete`}
              aria-describedby={`${inputId}-impact`}
              onKeyDown={(event) => {
                if (!busy && event.key === "Escape") cancelDelete();
              }}
            >
              <strong id={`${inputId}-delete`}>确认删除此账号保存的 API Key？</strong>
              <p id={`${inputId}-impact`}>删除后需要重新配置才能发送消息。已有对话、草稿和任务会保留。</p>
              <div className="settings-actions">
                <button
                  type="button"
                  autoFocus
                  className="settings-button"
                  disabled={Boolean(busy)}
                  onClick={cancelDelete}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="settings-button settings-key-delete"
                  disabled={Boolean(busy)}
                  onClick={(event) => void updateKey("DELETE", undefined, event.currentTarget.form ?? undefined)}
                >
                  {busy === "deleting" ? "正在删除…" : "确认删除"}
                </button>
              </div>
            </div>
          ) : (
            <div className="settings-actions">
              <button type="submit" className="settings-button is-primary" disabled={disabled}>
                {busy === "saving" ? "正在验证并保存…" : "测试连接并保存"}
              </button>
              {(status.configured || returnHref) && (
                <Link href={returnHref || "/assistant"} className="settings-button" prefetch={false}>
                  {returnHref && <ArrowLeft size={14} aria-hidden />}
                  {returnHref ? "返回原对话" : "打开 AI 助手"}
                </Link>
              )}
              {status.configured && (
                <button
                  type="button"
                  ref={deleteButton}
                  className="settings-button settings-key-delete"
                  disabled={disabled}
                  onClick={() => {
                    setVisible(false);
                    setError(undefined);
                    setResult(undefined);
                    setConfirmDelete(true);
                  }}
                >
                  <Trash2 size={14} aria-hidden /> 删除 API Key
                </button>
              )}
            </div>
          )}
        </form>
      )}
      {readFailed && (
        <button
          type="button"
          className="settings-button"
          onClick={() => {
            setError(undefined);
            setReadFailed(false);
            setRead({ changed: Boolean(status) });
          }}
        >
          重新读取设置
        </button>
      )}
      {error && (
        <>
          <p role="alert">{error.message}</p>
          {error.code && <AssistantRecoveryLink code={error.code} next={settingsHref} />}
        </>
      )}
    </section>
  );
}
