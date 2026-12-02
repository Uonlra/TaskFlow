import { z } from "zod";
import { taskPrioritySchema } from "@/features/tasks/types/task-values";

const storageKey = "taskflow:assistant:pending-confirmation";
const pendingConfirmationSchema = z.object({
  accountId: z.string().min(1),
  key: z.uuid(),
  values: z.object({
    title: z.string().min(1),
    description: z.string(),
    priority: taskPrioritySchema,
    status: z.literal("todo"),
    dueDate: z.iso.date().optional(),
  }),
});

export type PendingTaskConfirmation = z.infer<typeof pendingConfirmationSchema>;

export function newConfirmationKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // getRandomValues is also available on HTTP previews opened from a phone on the LAN.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function readPendingTaskConfirmation(accountId: string): PendingTaskConfirmation | null {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const result = pendingConfirmationSchema.safeParse(JSON.parse(raw));
    return result.success && result.data.accountId === accountId ? result.data : null;
  } catch {
    return null;
  }
}

export function storePendingTaskConfirmation(pending: PendingTaskConfirmation) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(pending));
  } catch {
    // The mounted panel also keeps the frozen operation in memory.
  }
}

export function clearPendingTaskConfirmation(pending?: PendingTaskConfirmation) {
  try {
    if (!pending || readPendingTaskConfirmation(pending.accountId)?.key === pending.key) {
      sessionStorage.removeItem(storageKey);
    }
  } catch {
    // Storage can be disabled or inaccessible in a browser session.
  }
}
