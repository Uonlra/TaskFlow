import "server-only";

import { AppwriteRequestError } from "@/shared/lib/appwrite/request";

type StorageIssue =
  "key_storage_not_configured" | "key_storage_permission" | "key_storage_unavailable" | "key_unreadable";

export class DeepSeekKeyStorageError extends Error {
  constructor(readonly code: StorageIssue) {
    super(code);
  }
}

export function reportDeepSeekStorageError(
  error: unknown,
  operation: "status" | "read" | "write" | "delete",
): StorageIssue {
  let code: StorageIssue = "key_storage_unavailable";
  if (error instanceof DeepSeekKeyStorageError) {
    code = error.code;
  } else if (error instanceof AppwriteRequestError && error.type !== "project_paused") {
    if (error.status === 401 || error.status === 403) code = "key_storage_permission";
    if (error.status === 404) code = "key_storage_not_configured";
  }
  console.warn("[assistant-key-storage]", {
    operation,
    code,
    ...(error instanceof AppwriteRequestError && { status: error.status }),
  });
  return code;
}
