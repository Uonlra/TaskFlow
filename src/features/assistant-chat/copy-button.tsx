"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

import styles from "./assistant-chat.module.css";

export function CopyButton({
  label,
  getText,
  showLabel = false,
}: {
  label: string;
  getText: () => string;
  showLabel?: boolean;
}) {
  const [state, setState] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!state) return;
    const id = setTimeout(() => setState(undefined), 2200);
    return () => clearTimeout(id);
  }, [state]);
  return (
    <button
      type="button"
      className={styles.retry}
      title={label}
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(getText());
          setState("copied");
        } catch {
          setState("failed");
        }
      }}
    >
      {state === "copied" ? <Check size={15} /> : <Copy size={15} />}
      {state ? <span role="status">{state === "copied" ? "已复制" : "请手动复制"}</span> : showLabel && label}
    </button>
  );
}
