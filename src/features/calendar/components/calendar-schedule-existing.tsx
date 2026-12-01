import { useRef, useState } from "react";
import type { Task } from "@/features/tasks/types/task.types";

export function CalendarScheduleExisting({
  day,
  load,
  onSchedule,
}: {
  day: string;
  load: () => Promise<Task[]>;
  onSchedule: (task: Task) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function open() {
    const ticket = ++request.current;
    dialog.current?.showModal();
    setBusy(true);
    setError("");
    setId("");
    setTasks([]);
    try {
      const candidates = await load();
      if (request.current === ticket) setTasks(candidates);
    } catch (err) {
      if (request.current === ticket) setError(err instanceof Error ? err.message : "读取任务失败");
    } finally {
      if (request.current === ticket) setBusy(false);
    }
  }
  async function save() {
    const task = tasks.find((t) => t.id === id);
    if (!task || saving) return;
    setSaving(true);
    setError("");
    try {
      await onSchedule(task);
      dialog.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存计划失败");
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <button type="button" className="tesla-action tesla-action--secondary" onClick={() => void open()}>
        安排已有任务
      </button>
      <dialog
        ref={dialog}
        className="calendar-schedule-dialog"
        aria-label="安排已有任务"
        onClose={() => {
          request.current++;
        }}
        onCancel={(e) => {
          if (saving) e.preventDefault();
        }}
      >
        <h2>安排已有任务</h2>
        <p>计划执行日　{day}</p>
        {busy ? (
          <p role="status">正在读取任务…</p>
        ) : tasks.length ? (
          <label>
            待安排的任务
            <select value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">选择任务</option>
              {tasks.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.title}
                  {task.dueDate ? " · " + task.dueDate.slice(0, 10) + " 截止" : ""}
                </option>
              ))}
            </select>
          </label>
        ) : (
          !error && <p>没有待安排的未完成任务。</p>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button
            className="tesla-action tesla-action--secondary"
            disabled={saving}
            onClick={() => dialog.current?.close()}
          >
            取消
          </button>
          <button className="tesla-action tesla-action--primary" disabled={!id || saving} onClick={() => void save()}>
            {saving ? "保存中…" : "保存计划"}
          </button>
        </footer>
      </dialog>
    </>
  );
}
