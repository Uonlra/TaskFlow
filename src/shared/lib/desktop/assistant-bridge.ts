import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { AssistantSearchPage } from "@/features/assistant/task-search-contract";

type AssistantSaveResult = { id: string } | { status: 400 | 403 | 409; message: string; taskId?: string };

export type DesktopAssistantBridge = {
  getContext(): Promise<{ accountId: string; syncEnabled: boolean }>;
  searchTasks(accountId: string, query: string, page: number): Promise<AssistantSearchPage>;
  onContextChanged(listener: () => void): () => void;
  saveTask(accountId: string, values: TaskFormValues, key: string): Promise<AssistantSaveResult>;
  openTask(accountId: string, taskId: string): Promise<void>;
  hide(): void;
};

declare global {
  interface Window {
    taskflowAssistantPanel?: DesktopAssistantBridge;
  }
}
