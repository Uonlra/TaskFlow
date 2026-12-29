"use client";

import {
  AlarmClock,
  ArrowUpLeft,
  CalendarDays,
  CalendarRange,
  ChartNoAxesCombined,
  ClipboardList,
  Flag,
  ListTree,
  MessagesSquare,
  RefreshCw,
  Route,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { AssistantWelcomeMark } from "./assistant-mark";
import styles from "./assistant-start.module.css";

export function AssistantWelcome({
  taskTitle,
  shared,
  planningCount,
}: {
  taskTitle?: string;
  shared?: boolean;
  planningCount?: number;
}) {
  return (
    <div className={styles.welcome}>
      <h2>
        <AssistantWelcomeMark />
        {planningCount && !shared
          ? `一起安排这 ${planningCount} 项待办`
          : taskTitle
            ? "一起梳理这项任务"
            : "今天想从哪件事开始？"}
      </h2>
      <p>
        {planningCount && !shared
          ? "告诉我可用的时间，或选择下方的提问开始规划。"
          : taskTitle
            ? shared
              ? "根据选中的任务信息，梳理进展、难点和下一步。"
              : "选择想共享的任务内容，或直接描述你遇到的问题。"
            : "输入目标或关联任务，我来帮你理清下一步。"}
      </p>
    </div>
  );
}

type Suggestion = { label: string; description: string; icon: LucideIcon; text: string; focused?: string };

const groups = [
  [
    {
      label: "安排今天",
      description: "按优先级排出今天的时间表",
      icon: CalendarDays,
      text: "请帮我安排今天的工作，按紧急程度和重要性排出优先级，预留休息与机动时间。",
      focused: "请结合这项任务的进度，帮我安排今天最值得推进的三件事，并估算所需时间。",
    },
    {
      label: "拆解目标",
      description: "把目标拆成可编辑的任务草稿",
      icon: ListTree,
      text: "请把下面的目标拆成可执行的步骤，并生成任务草稿。我的目标是",
      focused: "请把这项任务拆成可执行的步骤，并为下一阶段生成任务草稿。",
    },
    {
      label: "复盘进展",
      description: "梳理已有成果和下一步行动",
      icon: ChartNoAxesCombined,
      text: "请帮我复盘这周的进展，梳理已完成的工作、遇到的困难和下一步行动。",
      focused: "请根据我提供的任务信息，梳理关键进展、尚未解决的问题和下一步行动。",
    },
  ],
  [
    {
      label: "准备会议",
      description: "列出会议议程和待确认的问题",
      icon: MessagesSquare,
      text: "请帮我拟一份 30 分钟的会议议程，标出需要提前准备的材料和会上要确认的问题。会议主题是",
      focused: "请围绕这项任务拟一份 30 分钟的讨论议程，列出要准备的材料和待确认的问题。",
    },
    {
      label: "整理笔记",
      description: "提取决定和需要跟进的事项",
      icon: ClipboardList,
      text: "请把下面的笔记整理为已确认的决定、需要跟进的事项和未解决的问题。",
      focused: "请结合这项任务，把我补充的笔记整理成已确定的事项、待跟进的行动和未解决的问题。",
    },
    {
      label: "判断优先级",
      description: "找出现在最该做的三件事",
      icon: Flag,
      text: "请从待办中选出最该先做的三件事，解释排序依据，并指出哪些可以推迟。若没有待办信息，请先问我。",
      focused: "请从这项任务中选出最重要的三个步骤，说明先后顺序和依赖关系。",
    },
  ],
  [
    {
      label: "规划下周",
      description: "按截止时间分配每天的工作",
      icon: CalendarRange,
      text: "请结合我的可用时间和截止日期，排出下周的每日计划，给临时安排留出余地。不清楚的时间先问我。",
      focused: "请帮我制定下周推进这项任务的计划，标出每天的关键成果和需要预留的时间。",
    },
    {
      label: "寻找突破口",
      description: "分析卡点，找到可行的替代方案",
      icon: Route,
      text: "请帮我分析遇到的困难，给出两种可行方案，比较各自需要的时间和风险。我遇到的问题是",
      focused: "请帮我找出这项任务可能卡住的地方，给出两种推进方案，比较各自的时间成本和风险。",
    },
    {
      label: "专注 25 分钟",
      description: "选一件小事，设定完成标准",
      icon: AlarmClock,
      text: "我有 25 分钟可以专注工作。请帮我选出一件能在这段时间内完成的事，列出第一步和完成标准。",
      focused: "围绕当前任务，请选一个 25 分钟内能推进的小目标，列出第一步和完成标准。",
    },
  ],
];

const relevantPrompts = {
  planning: [
    {
      label: "排出顺序",
      description: "综合截止日和优先级排序",
      icon: ListTree,
      text: "请给选中的待办排出执行顺序，说明最先做哪一项、为什么，并注明哪些缺少日期。",
    },
    {
      label: "安排今天",
      description: "估算用时，留出机动时间",
      icon: CalendarDays,
      text: "请把选中的待办排进今天的时间表，估算每项用时，保留机动时间，并标出可以推迟的事项。",
    },
    {
      label: "检查风险",
      description: "找出逾期、冲突和可能的阻塞",
      icon: AlarmClock,
      text: "请检查这些待办的排期风险，区分已经逾期、日期冲突和需要我确认的信息，并给出调整建议。",
    },
  ],
  evolution: [
    {
      label: "梳理时间线",
      description: "按发生顺序回顾关键变化",
      icon: Route,
      text: "请按时间顺序梳理所选范围内的关键进展，标明每个转折对应的记录。",
    },
    {
      label: "核对成果",
      description: "区分提交、采纳和撤回记录",
      icon: ClipboardList,
      text: "请核对所选范围内的成果，分别列出提交、已采纳和已撤回的记录，注明尚不能确定的状态。",
    },
    {
      label: "下一步行动",
      description: "从进展中找出待解决的问题",
      icon: Flag,
      text: "请根据演进记录总结仍未解决的问题，结合现有证据，建议接下来最值得推进的三个步骤。",
    },
  ],
};
const templates = [
  ...groups.flat().flatMap(({ text, focused }) => [text, focused]),
  ...Object.values(relevantPrompts)
    .flat()
    .map(({ text }) => text),
];

export function AssistantSuggestions({
  onChoose,
  focused = false,
  mode = "default",
}: {
  onChoose: (text: string) => void;
  focused?: boolean;
  mode?: "default" | keyof typeof relevantPrompts;
}) {
  const [page, setPage] = useState(0);
  const suggestions = mode === "default" ? groups : [relevantPrompts[mode], ...groups];
  const visible: Suggestion[] = suggestions[page];
  return (
    <section className={styles.prompts} aria-label="快捷提问">
      <div className={styles.sectionTitle}>
        <h3>快捷提问</h3>
        <button
          className={styles.shuffle}
          type="button"
          onClick={() => setPage((index) => (index + 1) % suggestions.length)}
        >
          <RefreshCw size={14} aria-hidden />
          换一组
        </button>
      </div>
      <div className={styles.grid} aria-live="polite" aria-atomic="true">
        {visible.map((prompt) => {
          const { label, description, text, icon: Icon } = prompt;
          return (
            <button
              key={label}
              type="button"
              className={styles.example}
              onClick={() => onChoose(focused && prompt.focused ? prompt.focused : text)}
            >
              <span className={styles.symbol}>
                <Icon size={21} strokeWidth={1.85} aria-hidden />
              </span>
              <span className={styles.copy}>
                <strong>{label}</strong>
                <span>{description}</span>
              </span>
              <ArrowUpLeft className={styles.arrow} size={17} aria-hidden />
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function insertPrompt(input: HTMLTextAreaElement | null, prompt: string, change: (text: string) => void) {
  if (!input) return;
  const current = input.value;
  // Replace only a previously inserted template, keeping the user's own draft below it.
  const template = templates.find((value) => current === value || current.startsWith(value + "\n"));
  const draft = template ? current.slice(template.length + 1) : current;
  const next = current.startsWith(prompt) ? current : draft.trim() ? `${prompt}\n${draft}` : prompt;
  if (next.length > input.maxLength) {
    input.setCustomValidity("加入提问后会超出字数限制，请先缩短输入。");
    input.reportValidity();
    input.setCustomValidity("");
    return;
  }
  change(next);
  if (window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches) {
    input.animate?.(
      [
        { opacity: 0.45, transform: "translateY(4px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  }
  input.focus();
  requestAnimationFrame(() => input.setSelectionRange(input.value.length, input.value.length));
}
