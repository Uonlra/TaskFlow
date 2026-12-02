import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import { TASK_PRIORITIES, taskPrioritySchema } from "@/features/tasks/types/task-values";
import { EXAMPLE_TASK_INSTRUCTION, getExampleTaskDraft } from "./example-task-draft";
import styles from "./task-assistant-panel.module.css";

type TaskAssistantPanelProps = {
  open: boolean;
  onClose: () => void;
  onCreate: (values: TaskFormValues) => Promise<string>;
  onReload: () => Promise<boolean>;
};

const priorityLabels = { low: "低", medium: "中", high: "高" };
const exampleHelp = "此预览仅支持示例指令。可使用示例，或收起面板后手动新建任务。";

export function TaskAssistantPanel({ open, onClose, onCreate, onReload }: TaskAssistantPanelProps) {
  const titleId = useId();
  const helpId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const draftTitleRef = useRef<HTMLInputElement>(null);
  const taskLinkRef = useRef<HTMLAnchorElement>(null);
  const createPending = useRef(false);

  const [instruction, setInstruction] = useState("");
  const [draft, setDraft] = useState<TaskFormValues | null>(null);
  const [draftInstruction, setDraftInstruction] = useState<string | null>(null);
  const [instructionError, setInstructionError] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [createdTaskId, setCreatedTaskId] = useState<string | null>(null);
  const [refreshStatus, setRefreshStatus] = useState<"loading" | "ready" | "failed">("ready");
  const draftOutdated = draftInstruction !== null && draftInstruction !== instruction.trim();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (!open) {
      if (dialog.open) dialog.close();
      return;
    }

    if (!dialog.open) {
      dialog.showModal();
      const desktop = window.matchMedia("(min-width: 961px)").matches;
      if (taskLinkRef.current) {
        taskLinkRef.current.focus();
      } else if (desktop && !inputRef.current?.disabled) {
        (draftTitleRef.current ?? inputRef.current)?.focus();
      } else {
        closeRef.current?.focus();
      }
    }
  }, [open]);

  useEffect(() => {
    if (open && createdTaskId) taskLinkRef.current?.focus();
  }, [createdTaskId, open]);

  const generateDraft = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextDraft = getExampleTaskDraft(instruction);
    if (!nextDraft) {
      setInstructionError(true);
      inputRef.current?.focus();
      return;
    }

    // The preview has one supported instruction. Keep any edits when it is generated again.
    setDraft((current) => current ?? nextDraft);
    setDraftInstruction(instruction.trim());
    setInstructionError(false);
    setSaveError(null);
    window.requestAnimationFrame(() => draftTitleRef.current?.focus());
  };

  const reloadTasks = async () => {
    setRefreshStatus("loading");
    let reloaded: boolean;
    try {
      reloaded = await onReload();
    } catch {
      reloaded = false;
    }
    if (dialogRef.current) setRefreshStatus(reloaded ? "ready" : "failed");
  };

  const confirmCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = draft?.title.trim();
    if (!draft || !title || draftOutdated || createPending.current) return;

    createPending.current = true;
    setSaving(true);
    setSaveError(null);
    let taskId: string;
    try {
      taskId = await onCreate({ ...draft, title });
    } catch (error) {
      createPending.current = false;
      if (dialogRef.current) {
        setSaveError(error instanceof Error ? error.message : "创建任务失败，请稍后再试。");
        setSaving(false);
      }
      return;
    }

    if (!dialogRef.current) return;
    setSaving(false);
    setCreatedTaskId(taskId);
    void reloadTasks();
  };

  const reset = () => {
    createPending.current = false;
    setInstruction("");
    setDraft(null);
    setDraftInstruction(null);
    setInstructionError(false);
    setCreatedTaskId(null);
    setRefreshStatus("ready");
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.panel}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className={styles.header}>
        <h2 id={titleId}>AI 助手</h2>
        <button ref={closeRef} type="button" className={styles.close} aria-label="收起 AI 助手" onClick={onClose}>
          收起
        </button>
      </div>
      <div className={styles.content} data-lenis-prevent>
        {createdTaskId ? (
          <section aria-label="创建结果" className={styles.result}>
            <p role="status">任务已创建。</p>
            <div className={styles.actions}>
              <Link
                ref={taskLinkRef}
                href={"/tasks/" + encodeURIComponent(createdTaskId)}
                className="tesla-action tesla-action--primary"
              >
                查看任务
              </Link>
              <button type="button" className={styles.secondary} disabled={refreshStatus === "loading"} onClick={reset}>
                再记一条
              </button>
            </div>
            {refreshStatus === "failed" && (
              <div className={styles.feedback}>
                <p role="status">任务已保存，暂时无法刷新列表。</p>
                <button type="button" className={styles.secondary} onClick={() => void reloadTasks()}>
                  重新加载列表
                </button>
              </div>
            )}
          </section>
        ) : (
          <>
            <form className={styles.form} onSubmit={generateDraft}>
              <label className={styles.field}>
                任务指令
                <textarea
                  ref={inputRef}
                  value={instruction}
                  onChange={(event) => {
                    setInstruction(event.target.value);
                    setInstructionError(false);
                  }}
                  placeholder={EXAMPLE_TASK_INSTRUCTION}
                  aria-describedby={helpId}
                  aria-invalid={instructionError || undefined}
                  rows={3}
                  disabled={saving}
                />
              </label>
              <p id={helpId} className={styles.hint} role={instructionError ? "alert" : undefined}>
                {instructionError ? exampleHelp : "示例预览。生成后可编辑草稿。"}
              </p>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={saving}
                  onClick={() => {
                    setInstruction(EXAMPLE_TASK_INSTRUCTION);
                    setInstructionError(false);
                  }}
                >
                  使用示例
                </button>
                <button
                  type="submit"
                  className="tesla-action tesla-action--primary"
                  disabled={saving || !instruction.trim()}
                >
                  生成草稿
                </button>
              </div>
            </form>

            {draft && (
              <form className={styles.draft} onSubmit={confirmCreate}>
                <fieldset disabled={saving || draftOutdated}>
                  <legend>任务草稿</legend>
                  <label className={styles.field}>
                    任务标题
                    <input
                      type="text"
                      ref={draftTitleRef}
                      value={draft.title}
                      onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                      required
                    />
                  </label>
                  <div className={styles.details}>
                    <label className={styles.field}>
                      截止日期
                      <input
                        type="date"
                        value={draft.dueDate ?? ""}
                        onChange={(event) => setDraft({ ...draft, dueDate: event.target.value })}
                      />
                    </label>
                    <label className={styles.field}>
                      优先级
                      <select
                        value={draft.priority}
                        onChange={(event) =>
                          setDraft({ ...draft, priority: taskPrioritySchema.parse(event.target.value) })
                        }
                      >
                        {TASK_PRIORITIES.map((priority) => (
                          <option key={priority} value={priority}>
                            {priorityLabels[priority]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <button type="submit" className="tesla-action tesla-action--primary" disabled={!draft.title.trim()}>
                    {saving ? "正在创建…" : "确认创建"}
                  </button>
                </fieldset>
                {draftOutdated && (
                  <div className={styles.feedback}>
                    <p role="status">任务指令已修改。重新生成草稿，或恢复原指令以继续编辑。</p>
                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={() => {
                        setInstruction(draftInstruction);
                        setInstructionError(false);
                        window.requestAnimationFrame(() => draftTitleRef.current?.focus());
                      }}
                    >
                      恢复原指令
                    </button>
                  </div>
                )}
                {saveError && !draftOutdated && (
                  <p className={styles.feedback} role="alert">
                    {saveError}
                  </p>
                )}
              </form>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
