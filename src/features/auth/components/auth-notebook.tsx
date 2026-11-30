"use client";

import { BookOpen, CalendarDays, Check, Circle, CircleDashed } from "lucide-react";
import { useState } from "react";

const agenda = [
  { time: "09:00", title: "整理本周阅读笔记", category: "学习", inProgress: false },
  { time: "11:30", title: "完成项目设计稿", category: "工作", inProgress: true },
  { time: "16:00", title: "为周末留点时间", category: "生活", inProgress: false },
];

export function AuthNotebook() {
  const [completed, setCompleted] = useState([agenda[0].time]);

  function toggleTask(time: string) {
    setCompleted((current) =>
      current.includes(time) ? current.filter((entry) => entry !== time) : [...current, time],
    );
  }

  return (
    <section className="auth-notebook" aria-label="今日计划示例">
      <header className="auth-notebook-header">
        <BookOpen size={18} aria-hidden="true" />
        <span>今日计划</span>
        <small>示例</small>
      </header>
      <ul className="auth-agenda">
        {agenda.map(({ time, title, category, inProgress }) => {
          const done = completed.includes(time);
          const Icon = done ? Check : inProgress ? CircleDashed : Circle;
          const status = done ? "已完成" : inProgress ? "进行中" : "待处理";

          return (
            <li key={time}>
              <button
                type="button"
                className="auth-agenda-task"
                data-state={done ? "done" : inProgress ? "active" : "pending"}
                aria-pressed={done}
                onClick={() => toggleTask(time)}
              >
                <span className="auth-agenda-icon">
                  <Icon size={16} aria-hidden="true" />
                </span>
                <span>
                  <strong>{title}</strong>
                  <small>
                    {category} · {status}
                  </small>
                </span>
                <time dateTime={time}>{time}</time>
              </button>
            </li>
          );
        })}
      </ul>
      <footer className="auth-notebook-footer">
        <CalendarDays size={15} aria-hidden="true" />
        今日进度
        <output>
          {completed.length} / {agenda.length} 已完成
        </output>
      </footer>
      <div
        className="auth-notebook-progress"
        role="progressbar"
        aria-label="示例任务完成进度"
        aria-valuenow={completed.length}
        aria-valuemin={0}
        aria-valuemax={agenda.length}
        aria-valuetext={`${completed.length} / ${agenda.length} 已完成`}
      >
        <span style={{ transform: `scaleX(${completed.length / agenda.length})` }} />
      </div>
    </section>
  );
}
