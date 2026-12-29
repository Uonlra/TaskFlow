"use client";

import { Settings2, X } from "lucide-react";
import Link from "next/link";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

import { PageToolbar } from "@/shared/components/layout/page-toolbar";

import styles from "./assistant-chat.module.css";
import { AssistantMark } from "./assistant-mark";
import type { AssistantSettingsLink } from "./assistant-navigation";

export function AssistantDialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  function dismiss() {
    const node = ref.current;
    if (!node?.animate || !window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches) {
      onClose();
      return;
    }
    if (node.dataset.closing) return;
    node.dataset.closing = "true";
    const exit = node.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(5px) scale(.99)" }], {
      duration: 120,
      easing: "ease-in",
      fill: "forwards",
    });
    exit.onfinish = () => {
      if (node.open) onClose();
    };
  }
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const trigger = document.activeElement;
    node.showModal();
    node.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      node.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      data-lenis-prevent
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div className={styles.dialogInner}>
        <header className={styles.dialogTitle}>
          <h2 id={titleId}>{title}</h2>
          <button className={styles.iconButton} type="button" aria-label="关闭" onClick={dismiss}>
            <X size={19} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function AssistantHeading({ children, title }: { children?: ReactNode; title?: string }) {
  return (
    <PageToolbar
      accessibleTitle="AI 助手"
      className={`page-toolbar--compact ${styles.pageHeader}`}
      context={
        <>
          <strong className="page-toolbar__title" aria-hidden="true">
            AI 助手
          </strong>
          <span className={styles.threadTitle} title={title}>
            {title || "DeepSeek"}
          </span>
        </>
      }
      controls={children}
    />
  );
}

export function AssistantLoading() {
  return (
    <div className={styles.loading} role="status">
      <AssistantMark size={40} />
      正在加载对话…
    </div>
  );
}

export function SettingsButton({ settingsLink }: { settingsLink: AssistantSettingsLink }) {
  return (
    <Link
      className="page-toolbar__icon-button"
      title="AI 助手设置"
      aria-label="AI 助手设置"
      prefetch={false}
      {...settingsLink}
    >
      <Settings2 size={18} />
    </Link>
  );
}

export function AssistantFooter() {
  return <p className={styles.footer}>AI 生成内容，请核对后再保存任务</p>;
}
