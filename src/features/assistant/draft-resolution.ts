import { z } from "zod";

import type { TaskPriority } from "@/features/tasks/types/task-values";
import type { TaskDraftExtraction, TaskDraftResponse } from "./draft-contract";

const dateOnlySchema = z.iso.date();
const dateExpression = new RegExp(
  [
    String.raw`(?<!\d)(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]?)(?!\d)`,
    "大后天|今天|明天|后天|昨天|前天",
    "(?:上上|下下|本|这|上|下)?个?(?:星期|礼拜|周)[一二三四五六日天]",
    String.raw`\b(?:(?:this|next|last) +)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\b`,
    String.raw`\b(?:today|tomorrow|yesterday)\b`,
  ].join("|"),
  "gi",
);
const weekdayNames = ["日", "一", "二", "三", "四", "五", "六"];
const englishWeekdayNames = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const relativeDays: Record<string, number> = {
  前天: -2,
  昨天: -1,
  今天: 0,
  明天: 1,
  后天: 2,
  大后天: 3,
  yesterday: -1,
  today: 0,
  tomorrow: 1,
};

const priorityExpressions: [TaskPriority, RegExp][] = [
  [
    "high",
    /高(?:的)?优先级|优先级\s*(?:[设改调标定]为|为|是|[:：=])?\s*高|非常紧急|很紧急|(?<!不|不太)紧急|很急|加急|\bhigh priority\b|\bpriority\s*(?::|=|is)?\s*high\b/gi,
  ],
  [
    "medium",
    /(?:中等?|普通)(?:的)?优先级|优先级\s*(?:[设改调标定]为|为|是|[:：=])?\s*(?:中等?|普通)|\b(?:normal|medium) priority\b|\bpriority\s*(?::|=|is)?\s*(?:normal|medium)\b/gi,
  ],
  [
    "low",
    /低(?:的)?优先级|优先级\s*(?:[设改调标定]为|为|是|[:：=])?\s*低|不(?:太)?紧急|不急|\blow priority\b|\bpriority\s*(?::|=|is)?\s*low\b/gi,
  ],
];

type DateMention = { text: string; index: number };

export function getLocalDate(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)?.value).join("-");
}

export function resolveTaskDraft(text: string, extraction: TaskDraftExtraction, localDate: string): TaskDraftResponse {
  if (extraction.intent !== "create_one") return { kind: "clarify", reason: extraction.intent };

  const title = extraction.title.trim();
  if (!title) return { kind: "clarify", reason: "missing_task" };

  const notices: string[] = [];
  const { deadlineText, plannedText, priorityText } = extraction;
  const dueDate = resolveDeadline(text, deadlineText, plannedText, localDate);
  if (dueDate === null && deadlineText?.trim()) notices.push("无法确定截止日期，请在草稿里核对填写。");
  if (plannedText?.trim() && text.includes(plannedText.trim())) {
    notices.push("草稿暂不填写计划日期。");
  }

  const priority = resolvePriority(text, priorityText);
  if (priority === null && priorityText?.trim()) notices.push("无法确定优先级，暂设为中。");

  return { kind: "draft", draft: { title, dueDate, priority: priority ?? "medium" }, notices };
}

function resolveDeadline(text: string, deadlineText: string | null, plannedText: string | null, localDate: string) {
  const evidence = deadlineText?.trim();
  if (!evidence || !text.includes(evidence)) return null;

  const mentions = Array.from(text.matchAll(dateExpression), (match): DateMention => ({
    text: match[0],
    index: match.index,
  }));
  if (
    mentions.some((mention, index) => {
      const next = mentions[index + 1];
      if (!next) return false;
      const connector = text.slice(mention.index + mention.text.length, next.index).trim();
      return /^(?:到|至|或(?:者)?|[~～–—-]|or|to)$/i.test(connector);
    })
  )
    return null;

  const planned = plannedText?.trim();
  const planMentions = planned && text.includes(planned) ? new Set(planned.match(dateExpression) ?? []) : new Set();
  const deadlineMentions = mentions.filter((mention) =>
    isDeadlineCandidate(text, mention, planMentions.has(mention.text)),
  );
  const chosenMentions = deadlineMentions.filter((mention) => evidence.includes(mention.text));
  const resolved = distinctDates(chosenMentions, localDate);
  const [dueDate] = resolved;
  if (resolved.size !== 1 || !dueDate) return null;

  const unaccounted = deadlineMentions.filter(
    (mention) => !evidence.includes(mention.text) && !planMentions.has(mention.text),
  );
  if (unaccounted.some((mention) => parseDateExpression(mention.text, localDate) !== dueDate)) return null;
  return dueDate;
}

function isDeadlineCandidate(text: string, mention: DateMention, extractedAsPlan: boolean) {
  const before = text.slice(0, mention.index).trimEnd();
  const after = text.slice(mention.index + mention.text.length).trimStart();
  const negatedOrStart =
    /(?:不是|不在|不要在?|别在?|不必在?|无需在?|不能在|不得在|不定在|不早于|不得早于|从|自|\bnot|\bafter|\bsince|\bfrom|\bbetween)$/i.test(
      before,
    ) || /^(?:(?:之?前|当天)?\s*(?:不|别|才)|之后|以后|过后|后|起|(?:after|or|onwards?)\b)/i.test(after);
  const range =
    /^(?:或|至|到(?=周|星期|礼拜|明天|后天|\d)|[~～–—-])/.test(after) ||
    /(?:周末|月底|年底)(?:到|至|或(?:者)?)$/.test(before);
  const clockTime =
    /^(?:凌晨|清晨|早晨|早上|上午|中午|下午|傍晚|晚上|午夜|(?:\d{1,2}|[一二两三四五六七八九十]{1,3})\s*(?:点|時|时|[:：])|T\d{2}:|at\b)/i.test(
      after,
    );
  if (negatedOrStart || range || clockTime) return false;

  const explicitDeadline =
    /(?:最晚|最迟|限于|截止到?|期限为|不晚于|不迟于|\bby)$/i.test(before) || /^(?:前|之前|以内|截止|到期)/.test(after);
  if (explicitDeadline) return true;

  return (
    !extractedAsPlan &&
    !/(?:计划在?|打算在?|安排在|安排到|定在|预约在)$/.test(before) &&
    !/^(?:计划|打算|开始|开会|见面|安排|预约|着手|处理|做(?!完|好))/.test(after)
  );
}

function distinctDates(mentions: DateMention[], localDate: string) {
  return new Set(mentions.map((mention) => parseDateExpression(mention.text, localDate)));
}

function parseDateExpression(value: string, localDate: string) {
  if (!dateOnlySchema.safeParse(localDate).success) return null;

  const absolute =
    value.match(/^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]?$/) ??
    value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/) ??
    value.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (absolute) {
    const [, year = localDate.slice(0, 4), month, day] = absolute;
    const isoDate = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
    return dateOnlySchema.safeParse(isoDate).success ? isoDate : null;
  }

  const anchor = new Date(localDate + "T00:00:00.000Z");
  const relative = relativeDays[value.toLowerCase()];
  if (relative !== undefined) return addDays(anchor, relative);

  const chineseWeekday = value.match(/^(上上|下下|本|这|上|下)?个?(?:星期|礼拜|周)([一二三四五六日天])$/);
  const englishWeekday = value.toLowerCase().match(/^(?:(this|next|last) +)?(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/);
  const weekday = chineseWeekday
    ? weekdayNames.indexOf(chineseWeekday[2] === "天" ? "日" : chineseWeekday[2])
    : englishWeekdayNames.indexOf(englishWeekday?.[2] ?? "");
  const week = chineseWeekday?.[1] ?? englishWeekday?.[1];
  if (weekday === -1) return null;
  if (!week) return addDays(anchor, (weekday - anchor.getUTCDay() + 7) % 7);

  const weekOffsets: Record<string, number> = {
    上上: -2,
    上: -1,
    last: -1,
    本: 0,
    这: 0,
    this: 0,
    下: 1,
    next: 1,
    下下: 2,
  };
  const daySinceMonday = (anchor.getUTCDay() + 6) % 7;
  const targetDaySinceMonday = (weekday + 6) % 7;
  return addDays(anchor, weekOffsets[week] * 7 - daySinceMonday + targetDaySinceMonday);
}

function addDays(anchor: Date, days: number) {
  anchor.setUTCDate(anchor.getUTCDate() + days);
  const date = anchor.toISOString().slice(0, 10);
  return dateOnlySchema.safeParse(date).success ? date : null;
}

function resolvePriority(text: string, priorityText: string | null): TaskPriority | null {
  const evidence = priorityText?.trim();
  if (!evidence || !text.includes(evidence)) return null;

  const mentions = priorityExpressions.flatMap(([priority, pattern]) =>
    Array.from(text.matchAll(pattern), (match) => ({ priority, text: match[0], index: match.index })),
  );
  if (mentions.some((mention) => /(?:不是|无需|不需要|不要|别设为)\s*$/.test(text.slice(0, mention.index)))) {
    return null;
  }
  const priorities = new Set(mentions.map((mention) => mention.priority));
  const [priority] = priorities;
  if (priorities.size !== 1) return null;
  return mentions.some((mention) => evidence.includes(mention.text) || mention.text.includes(evidence))
    ? priority
    : null;
}
