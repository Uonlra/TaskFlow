import { taskDraftResultSchema, taskDraftToolName } from "./task-draft";
import { taskReferencePattern } from "./task-references";

export const inputLimit = 8_000;
const characterBudget = 48_000;
const messageBudget = 100;

type InputMessage = {
  role: string;
  parts: readonly { type: string; text?: unknown; output?: unknown }[];
};

function getText({ role, parts }: InputMessage) {
  const text = parts
    .map((part) => {
      if (part.type === "text" && typeof part.text === "string") return part.text;
      if (role !== "assistant" || part.type !== `tool-${taskDraftToolName}`) return "";
      const proposal = taskDraftResultSchema.safeParse(part.output);
      if (!proposal.success) return "";
      return `\n此前建议的草稿标题：${JSON.stringify(proposal.data.drafts.map(({ title }) => title))}。\n`;
    })
    .join("");
  return role === "assistant" ? text.replace(taskReferencePattern, "") : text;
}

// Persist the full transcript locally. Only a bounded, text-only suffix goes on the wire.
// This also accepts older clients' message parts on the server.
export function conversationWindow(messages: readonly InputMessage[]) {
  const latest = messages.at(-1);
  if (latest?.role !== "user") return [];
  const prompt = getText(latest);
  if (!prompt.trim() || prompt.length > inputLimit) return [];
  const result: { role: "user" | "assistant"; content: string }[] = [{ role: "user", content: prompt }];
  let remaining = characterBudget - prompt.length;
  for (let index = messages.length - 2; index >= 0 && result.length < messageBudget; index--) {
    const message = messages[index];
    if (message.role !== "user" && message.role !== "assistant") continue;
    const content = getText(message);
    if (!content.trim()) continue;
    if (content.length > remaining || content.length > 16_000) break;
    remaining -= content.length;
    result.push({ role: message.role, content });
  }
  return result.reverse();
}

export function messagesForTransport(messages: readonly InputMessage[]) {
  return conversationWindow(messages).map(({ role, content }) => ({ role, parts: [{ type: "text", text: content }] }));
}
