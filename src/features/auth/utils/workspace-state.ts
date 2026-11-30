export function getWorkspaceErrorMessage(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : "";

  if (!message || message.includes("请先登录")) {
    return fallback;
  }

  return message;
}
