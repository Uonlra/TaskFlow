import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { TaskEvolutionCommand } from "@/features/tasks/schemas/task-evolution-schema";
import type { Task } from "@/features/tasks/types/task.types";
import type { TaskEditField } from "@/features/tasks/sync/task-sync-merge";
import type { TaskBranchTransferResult } from "@/features/tasks/domain/task-evolution-storage";
import type { TaskBackupRecord, TaskRestoreSummary } from "@/features/tasks/utils/task-backup";
import type {
  TaskSyncConflict,
  TaskSyncFailureCode,
  TaskSyncResolution,
  ResolveTaskSyncConflict,
  SyncDownloadIssue,
} from "@/features/tasks/types/task-sync.types";

export type DesktopLocalTasksBridge = {
  transferBranch?(input: {
    accountId: string;
    taskId: string;
    command: TaskEvolutionCommand;
  }): Promise<TaskBranchTransferResult>;
  executeEvolution(input: { accountId: string; taskId: string; command: TaskEvolutionCommand }): Promise<Task>;
  list(input: { accountId: string }): Promise<Task[]>;
  get(input: { accountId: string; taskId: string }): Promise<Task | null>;
  upsert(input: { accountId: string; tasks: Task[]; watermark?: string }): Promise<Task[]>;
  create(input: { accountId: string; task: TaskFormValues }): Promise<Task>;
  restoreBackups?(input: { accountId: string; tasks: TaskBackupRecord[] }): Promise<TaskRestoreSummary>;
  update(input: { accountId: string; taskId: string; task: TaskFormValues }): Promise<Task>;
  updateStatus(input: { accountId: string; taskId: string; status: Task["status"] }): Promise<Task>;
  delete(input: { accountId: string; taskId: string }): Promise<void>;
};

export type DesktopSyncOperation = {
  operationId: string;
  accountId: string;
  taskId: string;
  operation: "upsert" | "delete";
  payload: unknown;
  clientUpdatedAt: string;
  baseUpdatedAt?: string | null;
  restoredFromBackup?: true;
  base?: Task;
  touchedFields?: TaskEditField[];
  attempts: number;
  lastError?: string;
  createdAt: string;
};

export type SyncHistoryEntry = { id: number; source: "local" | "cloud"; savedAt: string; task: Task };
export type DesktopSyncAcknowledgement = { operationId: string; submitted?: Task; restoredFromBackup?: true };
export type DesktopSyncQueueBridge = {
  checkpoint?(input: { accountId: string }): Promise<string | null>;
  downloadIssues?(input: { accountId: string }): Promise<SyncDownloadIssue[]>;
  applyDownload?(input: {
    accountId: string;
    tasks: Task[];
    watermark?: string;
    issues: SyncDownloadIssue[];
  }): Promise<number>;
  history?(input: { accountId: string }): Promise<SyncHistoryEntry[]>;
  restoreHistory?(input: { accountId: string; id: number }): Promise<Task>;
  conflicts?(input: { accountId: string }): Promise<TaskSyncConflict[]>;
  refreshConflict?(input: { accountId: string; taskId: string; operationId: string; remote: Task }): Promise<void>;
  resolution?(input: { accountId: string; resolutionId: string }): Promise<TaskSyncResolution | null>;
  resolve?(input: ResolveTaskSyncConflict): Promise<TaskSyncResolution>;
  settle?(input: { accountId: string; operations: DesktopSyncAcknowledgement[]; tasks: Task[] }): Promise<Task[]>;
  list(input: { accountId: string; limit?: number }): Promise<DesktopSyncOperation[]>;
  acknowledge(input: { accountId: string; operations: Array<{ operationId: string }> }): Promise<void>;
  fail(input: {
    accountId: string;
    failures: Array<{ operationId: string; message?: string; code?: TaskSyncFailureCode; remote?: Task }>;
  }): Promise<void>;
};

export type DesktopAuthBridge = {
  get(): Promise<unknown>;
  set(envelope: unknown): Promise<void>;
  clear(): Promise<void>;
};

export type DesktopUpdateState = {
  phase:
    | "disabled"
    | "idle"
    | "checking"
    | "available"
    | "not-available"
    | "downloading"
    | "downloaded"
    | "installing"
    | "error";
  currentVersion: string;
  channel: "beta" | "latest";
  version: string | null;
  percent: number;
  message: string;
};

export type TaskflowDesktopBridge = {
  shell?: {
    quickWindow: boolean;
    menu(): Promise<void>;
    theme(dark: boolean): Promise<void>;
    onSettings(listener: () => void): () => void;
    onTasksChanged(listener: (input: { accountId: string }) => void): () => void;
  };
  quickCapture?: {
    show(): Promise<void>;
    hide(): Promise<void>;
    create(input: { accountId: string; task: TaskFormValues }): Promise<Task>;
    onFocus(listener: () => void): () => void;
  };
  shortcuts?: {
    get(): Promise<DesktopShortcutState>;
    set(input: { shortcut: string; enabled: boolean }): Promise<DesktopShortcutState>;
  };
  updates: {
    getState(): Promise<DesktopUpdateState>;
    check(): Promise<DesktopUpdateState>;
    download(): Promise<DesktopUpdateState>;
    install(): Promise<void>;
    subscribe(listener: (state: DesktopUpdateState) => void): () => void;
  };
  workspace: {
    get(): Promise<{ accountId: string; syncEnabled: boolean }>;
    connect(): Promise<{ accountId: string; syncEnabled: boolean }>;
    pause(): Promise<{ accountId: string; syncEnabled: boolean }>;
  };
  isDesktop: true;
  platform: string;
  version: string;
  localTasks: DesktopLocalTasksBridge;
  syncQueue: DesktopSyncQueueBridge;
  auth: DesktopAuthBridge;
};

export type DesktopShortcutState = { shortcut: string; enabled: boolean; registered: boolean; message: string };

declare global {
  interface Window {
    taskflowDesktop?: TaskflowDesktopBridge;
  }
}

export function getDesktopBridge() {
  if (typeof window === "undefined") return null;
  return window.taskflowDesktop ?? null;
}

export function isDesktopRuntime() {
  return Boolean(getDesktopBridge()?.isDesktop);
}
