import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import { TASK_PRIORITIES, taskPrioritySchema } from "@/features/tasks/types/task-values";
import { ApiRequestError, requestJson } from "@/shared/lib/api/client";
import { taskDraftResponseSchema } from "./draft-contract";
import styles from "./task-assistant-panel.module.css";

type TaskAssistantPanelProps = {
  open: boolean;
  onClose: () => void;
  onCreate: (values: TaskFormValues) => Promise<string>;
  onReload: () => Promise<boolean>;
};

const EXAMPLE_TASK_INSTRUCTION = "周五交项目报告，设为高优先级";
const priorityLabels = { low: "低", medium: "中", high: "高" };
const clarifyMessages = {
  multiple_tasks: "请一次描述一条要创建的任务。",
  unsupported_action: "助手目前可以新建任务。请描述要创建的任务。",
  missing_task: "请补充要创建的任务。",
};
const generationErrorMessage = "暂时无法生成草稿，请重试或手动填写。";

type EditableDraft = {
  instruction: string;
  values: TaskFormValues;
  notices: string[];
  manual: boolean;
  edited: boolean;
};

export function TaskAssistantPanel({ open, onClose, onCreate, onReload }: TaskAssistantPanelProps) {
  const titleId = useId();
  const helpId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const draftTitleRef = useRef<HTMLInputElement>(null);
  const taskLinkRef = useRef<HTMLAnchorElement>(null);
  const createPending = useRef(false);
  const generationRequest = useRef<AbortController | null>(null);

  const [instruction, setInstruction] = useState("");
  const [draft, setDraft] = useState<EditableDraft | null>(null);
  const [instructionError, setInstructionError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [createdTaskId, setCreatedTaskId] = useState<string | null>(null);
  const [refreshStatus, setRefreshStatus] = useState<"loading" | "ready" | "failed">("ready");
  const draftOutdated = draft !== null && draft.instruction !== instruction.trim();

  useEffect(() => () => generationRequest.current?.abort(), []);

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
        const draftTitle = draftTitleRef.current;
        (draftTitle?.matches(":enabled") ? draftTitle : inputRef.current)?.focus();
      } else {
        closeRef.current?.focus();
      }
    }
  }, [open]);

  useEffect(() => {
    if (open && createdTaskId) taskLinkRef.current?.focus();
  }, [createdTaskId, open]);

  const focusDraft = () => {
    window.requestAnimationFrame(() => {
      if (dialogRef.current?.open) draftTitleRef.current?.focus();
    });
  };

  const cancelGeneration = () => {
    generationRequest.current?.abort();
    generationRequest.current = null;
    setGenerating(false);
  };

  const changeInstruction = (text: string) => {
    if (text !== instruction) cancelGeneration();
    setInstruction(text);
    setInstructionError(null);
  };

  const generateDraft = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = instruction.trim();
    if (!text || createPending.current || generationRequest.current) return;

    const controller = new AbortController();
    generationRequest.current = controller;
    setGenerating(true);
    setInstructionError(null);
    setSaveError(null);

    try {
      const payload = await requestJson("/api/assistant/task-draft", {
        method: "POST",
        body: { text, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      const parsed = taskDraftResponseSchema.safeParse(payload);
      if (!parsed.success) {
        setInstructionError(generationErrorMessage);
        return;
      }

      const result = parsed.data;
      if (result.kind === "clarify") {
        setInstructionError(clarifyMessages[result.reason]);
        return;
      }

      setDraft((current) =>
        current?.instruction === text && current.edited
          ? current
          : {
              instruction: text,
              values: { ...result.draft, dueDate: result.draft.dueDate ?? "", description: "", status: "todo" },
              notices: result.notices,
              manual: false,
              edited: false,
            },
      );
      focusDraft();
    } catch (error) {
      if (!controller.signal.aborted) {
        setInstructionError(error instanceof ApiRequestError ? error.message : generationErrorMessage);
      }
    } finally {
      if (generationRequest.current === controller) {
        generationRequest.current = null;
        if (!controller.signal.aborted) setGenerating(false);
      }
    }
  };

  const fillManually = () => {
    cancelGeneration();
    setInstructionError(null);
    setSaveError(null);
    const text = instruction.trim();
    setDraft((current) => {
      if (current?.instruction === text && current.manual) return current;

      const values =
        current?.instruction === text
          ? { ...current.values, description: instruction }
          : ({
              title: "",
              description: instruction,
              status: "todo",
              priority: "medium",
              dueDate: "",
            } satisfies TaskFormValues);
      return { instruction: text, values, notices: [], manual: true, edited: true };
    });
    focusDraft();
  };

  const editDraft = (changes: Partial<TaskFormValues>) => {
    cancelGeneration();
    setDraft((current) => current && { ...current, values: { ...current.values, ...changes }, edited: true });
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
    const title = draft?.values.title.trim();
    if (!draft || !title || draftOutdated || generationRequest.current || createPending.current) return;

    createPending.current = true;
    setSaving(true);
    setSaveError(null);
    let taskId: string;
    try {
      taskId = await onCreate({ ...draft.values, title });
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
    setInstructionError(null);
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
                  onChange={(event) => changeInstruction(event.target.value)}
                  placeholder={EXAMPLE_TASK_INSTRUCTION}
                  aria-describedby={instructionError ? helpId + " " + helpId + "-error" : helpId}
                  rows={3}
                  disabled={saving}
                />
              </label>
              <p id={helpId} className={styles.hint}>
                点击「生成草稿」会将本次指令发送给模型服务。
              </p>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={saving}
                  onClick={() => changeInstruction(EXAMPLE_TASK_INSTRUCTION)}
                >
                  使用示例
                </button>
                <button
                  type="submit"
                  className="tesla-action tesla-action--primary"
                  disabled={saving || generating || !instruction.trim()}
                >
                  生成草稿
                </button>
                {generating && (
                  <button type="button" className={styles.secondary} onClick={cancelGeneration}>
                    取消生成
                  </button>
                )}
              </div>
              {generating && (
                <p className={styles.hint} role="status">
                  正在生成草稿…
                </p>
              )}
              {instructionError && (
                <div className={styles.feedback}>
                  <p id={helpId + "-error"} role="alert">
                    {instructionError}
                  </p>
                  <button type="button" className={styles.secondary} onClick={fillManually}>
                    手动填写
                  </button>
                </div>
              )}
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
                      value={draft.values.title}
                      onChange={(event) => editDraft({ title: event.target.value })}
                      required
                    />
                  </label>
                  {draft.manual && (
                    <label className={styles.field}>
                      任务描述
                      <textarea
                        value={draft.values.description}
                        onChange={(event) => editDraft({ description: event.target.value })}
                        rows={3}
                      />
                    </label>
                  )}
                  <div className={styles.details}>
                    <label className={styles.field}>
                      截止日期
                      <input
                        type="date"
                        value={draft.values.dueDate ?? ""}
                        onChange={(event) => editDraft({ dueDate: event.target.value })}
                      />
                    </label>
                    <label className={styles.field}>
                      优先级
                      <select
                        value={draft.values.priority}
                        onChange={(event) => editDraft({ priority: taskPrioritySchema.parse(event.target.value) })}
                      >
                        {TASK_PRIORITIES.map((priority) => (
                          <option key={priority} value={priority}>
                            {priorityLabels[priority]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {draft.notices.length > 0 && (
                    <ul className={styles.notices}>
                      {draft.notices.map((notice, index) => (
                        <li key={index}>{notice}</li>
                      ))}
                    </ul>
                  )}
                  <button
                    type="submit"
                    className="tesla-action tesla-action--primary"
                    disabled={generating || !draft.values.title.trim()}
                  >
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
                        changeInstruction(draft.instruction);
                        focusDraft();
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
