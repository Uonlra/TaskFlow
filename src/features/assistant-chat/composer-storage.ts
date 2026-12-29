import { originalThreadId } from "./session-snapshot";

type ComposerValue = "draft" | "failed-message" | "settings-return";

export function assistantComposerStorage(accountId: string, threadId = originalThreadId) {
  const scope = threadId === originalThreadId ? "" : `${threadId}.`;
  const prefix = `taskflow.assistant-composer.v1.${encodeURIComponent(accountId)}.${scope}`;
  return {
    read(value: ComposerValue) {
      try {
        return sessionStorage.getItem(prefix + value) ?? "";
      } catch {
        return "";
      }
    },
    write(value: ComposerValue, text: string) {
      try {
        if (text) sessionStorage.setItem(prefix + value, text);
        else sessionStorage.removeItem(prefix + value);
        return true;
      } catch {
        return false;
      }
    },
  };
}
