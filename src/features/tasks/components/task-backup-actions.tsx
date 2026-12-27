"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { ChevronDown } from "lucide-react";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { TaskBackupRecord, TaskRestoreSummary } from "@/features/tasks/utils/task-backup";
import {
  parseTaskImportPayload,
  parseTaskRestorePayload,
  PartialTaskImportError,
} from "@/features/tasks/utils/task-transfer";
import { useToast } from "@/shared/providers/toast-provider";

type BackupAction = "copy" | "restore";

type TaskBackupActionsProps = {
  onImportTasks: (tasks: TaskFormValues[]) => Promise<number>;
  onRestoreTasks: (tasks: TaskBackupRecord[]) => Promise<TaskRestoreSummary>;
  onExportTasks?: () => void | Promise<void>;
};

export function TaskBackupActions({ onImportTasks, onRestoreTasks, onExportTasks }: TaskBackupActionsProps) {
  const restoreInput = useRef<HTMLInputElement>(null);
  const copyInput = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const triggerRef = useRef<HTMLElement>(null);
  const [activeAction, setActiveAction] = useState<BackupAction | null>(null);
  const { showToast } = useToast();

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const menu = menuRef.current;
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  const closeMenu = () => {
    if (menuRef.current) menuRef.current.open = false;
    triggerRef.current?.focus();
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>, action: BackupAction) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setActiveAction(action);
    let canRetryRestore = false;
    try {
      const payload: unknown = JSON.parse(await file.text());
      if (action === "restore") {
        const tasks = parseTaskRestorePayload(payload);
        canRetryRestore = true;
        const result = await onRestoreTasks(tasks);
        showToast({
          title: result.conflict ? "部分任务未还原" : "备份还原完成",
          description: `已还原 ${result.restored} 项，已有 ${result.unchanged} 项，同 ID 冲突 ${result.conflict} 项。`,
          tone: result.conflict ? "error" : "success",
        });
      } else {
        const count = await onImportTasks(parseTaskImportPayload(payload));
        showToast({ title: "任务已导入", description: `已追加 ${count} 项任务。`, tone: "success" });
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "无法读取任务文件，请稍后再试。";
      showToast({
        title: action === "restore" ? "还原失败" : error instanceof PartialTaskImportError ? "部分导入" : "导入失败",
        description: canRetryRestore ? `${reason} 可以重新选择同一份备份继续还原。` : reason,
        tone: "error",
      });
    } finally {
      setActiveAction(null);
    }
  };

  return (
    <details
      ref={menuRef}
      className="task-backup-actions"
      aria-busy={activeAction !== null}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !menuRef.current?.open) return;
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
      }}
    >
      <summary ref={triggerRef} className="task-backup-actions__trigger" aria-label="任务备份">
        {activeAction === "restore" ? "正在还原" : activeAction === "copy" ? "正在导入" : "备份"}
        <ChevronDown size={14} aria-hidden="true" />
      </summary>
      <input
        ref={restoreInput}
        type="file"
        accept="application/json,.json"
        aria-label="选择还原文件"
        hidden
        onChange={(event) => void handleFile(event, "restore")}
      />
      <input
        ref={copyInput}
        type="file"
        accept="application/json,.json"
        aria-label="选择副本文件"
        hidden
        onChange={(event) => void handleFile(event, "copy")}
      />
      <div className="task-backup-actions__menu">
        <button
          type="button"
          disabled={activeAction !== null}
          onClick={() => {
            closeMenu();
            restoreInput.current?.click();
          }}
        >
          还原备份
        </button>
        <button
          type="button"
          disabled={activeAction !== null}
          onClick={() => {
            closeMenu();
            copyInput.current?.click();
          }}
        >
          导入副本
        </button>
        {onExportTasks ? (
          <button
            type="button"
            disabled={activeAction !== null}
            onClick={() => {
              closeMenu();
              void onExportTasks();
            }}
          >
            导出任务
          </button>
        ) : null}
      </div>
    </details>
  );
}
