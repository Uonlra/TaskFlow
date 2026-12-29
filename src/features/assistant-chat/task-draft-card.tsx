"use client";

import { useAuiState, type ToolCallMessagePartProps } from "@assistant-ui/react";
import { Check, ChevronDown, CircleCheck, ClipboardList } from "lucide-react";
import Link from "next/link";
import { createContext, useContext, useRef, useState, type FormEvent } from "react";

import { remoteTaskRepository } from "@/features/tasks/repositories/remote-task-repository";
import { ApiRequestError } from "@/shared/lib/api/client";
import { ROUTES } from "@/shared/lib/constants/routes";

import styles from "./assistant-chat.module.css";
import type { AssistantSession } from "./assistant-session";
import type { LocalSessionStatus } from "./local-session";
import { draftEditsSchema, type DraftSaveState } from "./session-snapshot";
import {
  taskDraftDescriptionLimit,
  taskDraftFieldsSchema,
  taskDraftResultSchema,
  taskDraftTitleLimit,
  type TaskDraft,
} from "./task-draft";

type TaskDraftSession = {
  accountId: string;
  session: AssistantSession;
  setStorageStatus: (status: LocalSessionStatus) => void;
  generateDrafts?: (sourceId: string) => void;
};
export const TaskDraftSessionContext = createContext<TaskDraftSession | null>(null);

export function TaskDraftCards({ result, isError }: ToolCallMessagePartProps) {
  const draftSession = useContext(TaskDraftSessionContext);
  const isRunning = useAuiState(({ message }) => message.status?.type === "running");
  if (isError) return <p role="alert">任务草稿生成失败，请重新生成。</p>;
  if (!draftSession || result === undefined || isRunning) return null;

  const proposal = taskDraftResultSchema.safeParse(result);
  if (!proposal.success) return <p role="alert">任务草稿格式无效，请重新生成。</p>;

  return (
    <div className={styles.taskDrafts}>
      {proposal.data.drafts.map((draft, index, drafts) => (
        <TaskDraftCard
          key={draft.id + ":" + draftSession.session.draftVersion}
          draft={draft}
          draftSession={draftSession}
          position={drafts.length > 1 ? `${index + 1} / ${drafts.length}` : undefined}
        />
      ))}
    </div>
  );
}

function TaskDraftCard({
  draft,
  draftSession,
  position,
}: {
  draft: TaskDraft;
  draftSession: TaskDraftSession;
  position?: string;
}) {
  const { accountId, session, setStorageStatus } = draftSession;
  const [restored] = useState(() => session.readDraft(draft.id));
  const [threadId] = useState(() => session.threadId);
  const initialFields = session.readDraft(draft.id)?.fields ?? restored?.fields ?? draft;
  const [expanded, setExpanded] = useState(true);
  const [latePlan, setLatePlan] = useState(
    Boolean(initialFields.plannedDate && initialFields.dueDate && initialFields.plannedDate > initialFields.dueDate),
  );
  const [state, setState] = useState<DraftSaveState>(() => {
    if (restored?.state.status === "saving") {
      return { status: "failed", message: "上次保存结果待确认，请重试。" };
    }
    return restored?.state ?? { status: "editing" };
  });
  const saving = useRef(false);

  function updateDraft(nextState: DraftSaveState, form: HTMLFormElement) {
    const fields = draftEditsSchema.safeParse(Object.fromEntries(new FormData(form)));
    if (fields.success) {
      const { plannedDate, dueDate } = fields.data;
      setLatePlan(Boolean(plannedDate && dueDate && plannedDate > dueDate));
      setStorageStatus(session.saveDraft(draft.id, { fields: fields.data, state: nextState }, threadId));
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || state.status === "saved" || state.status === "discarded") return;

    const fields = taskDraftFieldsSchema.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    if (!fields.success) {
      const failure = { status: "failed", message: fields.error.issues[0]?.message ?? "请检查任务草稿。" } as const;
      updateDraft(failure, event.currentTarget);
      setState(failure);
      return;
    }

    const input = fields.data;
    function report(nextState: DraftSaveState) {
      setStorageStatus(session.saveDraft(draft.id, { fields: input, state: nextState }, threadId));
      setState(nextState);
    }
    saving.current = true;
    report({ status: "saving" });
    try {
      if ((await session.flush()) === "conflict") {
        report({ status: "failed", message: "会话已在其他设备更新，请先载入云端版本。" });
        return;
      }
      const task = await remoteTaskRepository.create(
        { ...input, status: "todo" },
        { confirmation: { idempotencyKey: draft.id, accountId } },
      );
      report({ status: "saved", taskId: task.id, title: task.title });
    } catch (error) {
      report({
        status: "failed",
        message: error instanceof ApiRequestError ? error.message : "暂时无法确认保存结果，请重试。",
        existingTaskId: error instanceof ApiRequestError ? error.taskId : undefined,
      });
    } finally {
      saving.current = false;
    }
  }

  if (state.status === "discarded") {
    return (
      <div className={styles.draftStatus} role="status">
        <span>已丢弃草稿：{initialFields.title || draft.title}</span>
        <button
          className={styles.textButton}
          type="button"
          onClick={() => {
            const edit = { status: "editing" } as const;
            setStorageStatus(session.saveDraft(draft.id, { fields: initialFields, state: edit }, threadId));
            setState(edit);
          }}
        >
          撤销
        </button>
      </div>
    );
  }
  if (state.status === "saved") {
    return (
      <div className={styles.draftStatus} role="status">
        <strong>
          <CircleCheck size={17} aria-hidden />
          已保存：{state.title}
        </strong>
        <OpenSavedTask taskId={state.taskId} />
      </div>
    );
  }

  return (
    <form
      className={styles.taskDraft}
      aria-label={`任务草稿：${draft.title}`}
      onSubmit={save}
      onChange={(event) => updateDraft(state, event.currentTarget)}
    >
      <button
        type="button"
        className={styles.draftHeading}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <ClipboardList aria-hidden size={18} />
        <span>{expanded ? "任务草稿" : initialFields.title || draft.title}</span>
        {position && <small>{position}</small>}
        <ChevronDown size={17} aria-hidden />
      </button>
      <fieldset disabled={state.status === "saving"} hidden={!expanded}>
        <label>
          标题
          <input name="title" defaultValue={initialFields.title} maxLength={taskDraftTitleLimit} required />
        </label>
        <label>
          描述
          <textarea
            name="description"
            defaultValue={initialFields.description}
            maxLength={taskDraftDescriptionLimit}
            rows={2}
          />
        </label>
        <div className={styles.draftSchedule}>
          <label>
            优先级
            <select name="priority" defaultValue={initialFields.priority}>
              <option value="low">低</option>
              <option value="medium">中</option>
              <option value="high">高</option>
            </select>
          </label>
          <label>
            计划日期
            <input type="date" name="plannedDate" defaultValue={initialFields.plannedDate ?? ""} />
          </label>
          <label>
            截止日期
            <input type="date" name="dueDate" defaultValue={initialFields.dueDate} />
          </label>
        </div>
        {latePlan && (
          <p className={styles.scheduleWarning} role="status">
            计划日期晚于截止日期，请核对时间安排。
          </p>
        )}
        <div className={styles.draftActions}>
          <button type="submit">
            <Check size={16} aria-hidden />
            {state.status === "saving" ? "保存中…" : state.status === "failed" ? "重试保存" : "保存任务"}
          </button>
          <button
            type="button"
            onClick={(event) => {
              if (saving.current || !event.currentTarget.form) return;
              const discarded = { status: "discarded" } as const;
              updateDraft(discarded, event.currentTarget.form);
              setState(discarded);
            }}
          >
            丢弃草稿
          </button>
        </div>
      </fieldset>
      {state.status === "failed" && (
        <p className={styles.error} role="alert">
          {state.message}
          {state.existingTaskId && <OpenSavedTask taskId={state.existingTaskId} />}
        </p>
      )}
    </form>
  );
}

function OpenSavedTask({ taskId }: { taskId: string }) {
  return (
    <Link
      className={styles.taskLink}
      href={`${ROUTES.tasks}/${encodeURIComponent(taskId)}`}
      prefetch={false}
      target="_blank"
      rel="noopener noreferrer"
    >
      打开任务
    </Link>
  );
}
