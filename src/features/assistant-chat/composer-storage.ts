type ComposerValue = "draft" | "failed-message";

export function assistantComposerStorage(accountId: string) {
  const prefix = `taskflow.assistant-composer.v1.${encodeURIComponent(accountId)}.`;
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
