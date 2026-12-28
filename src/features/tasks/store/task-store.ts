"use client";

import { create } from "zustand";
import type { TaskEvolutionCommand } from "@/features/tasks/schemas/task-evolution-schema";
import {
  assertOrdinaryTaskEdit,
  mergeOrdinaryTaskEdit,
  executeTaskEvolution,
  transferTaskBranch,
  restoreTaskEvolution,
  projectTaskEvolution,
  assertTaskEvolutionProjection,
} from "@/features/tasks/domain/task-evolution-storage";

import { remoteTaskRepository } from "@/features/tasks/repositories/remote-task-repository";
import { DesktopTaskRepository } from "@/features/tasks/repositories/desktop-task-repository";
import { getTaskRepository } from "@/features/tasks/repositories/task-repository-selector";
import type { TaskFormValues } from "@/features/tasks/schemas/task-schema";
import type { Task } from "@/features/tasks/types/task.types";
import { flushDesktopSyncQueue, pullDesktopSyncRecords } from "@/features/tasks/sync/desktop-sync";
import { sameTaskContent } from "@/features/tasks/sync/task-sync-merge";
import { parseTagsInput } from "@/features/tasks/utils/task-tags";
import {
  createTaskRestoreSummary,
  parseTaskBackupRecord,
  sameTaskBackupContent,
  type TaskBackupRecord,
  type TaskRestoreSummary,
} from "@/features/tasks/utils/task-backup";
import { hasAppwritePublicEnv } from "@/shared/lib/appwrite/env";
import { getDesktopBridge, isDesktopRuntime } from "@/shared/lib/desktop/bridge";
import { ApiRequestError } from "@/shared/lib/api/client";

let taskLoadVersion = 0;
let manualSync: { accountId: string; promise: Promise<void> } | null = null;
const MAX_MANUAL_SYNC_BATCHES = 20;

export const GUEST_TASKS_STORAGE_KEY = "u-task-guest-tasks";

type TaskStore = {
  tasks: Task[];
  hasLoadedTasks: boolean;
  isLoading: boolean;
  error: string | null;
  isCloudSyncing: boolean;
  lastLoadedUserId: string | null;
  clearTasks: () => void;
  hydrateGuestTasks: () => void;
  initializeTasks: (tasks: Task[], userId: string) => void;
  syncTasks: (userId?: string) => Promise<void>;
  migrateGuestTasksForAccount: (userId: string) => Promise<void>;
  syncCloudTasks: (userId: string) => Promise<void>;
  createTaskAsync: (input: TaskFormValues, userId?: string, idempotencyKey?: string) => Promise<string>;
  restoreBackups: (tasks: TaskBackupRecord[], userId?: string) => Promise<TaskRestoreSummary>;
  updateTask: (id: string, input: TaskFormValues, userId?: string) => Promise<void>;
  updateTaskStatus: (id: string, status: Task["status"], userId?: string) => Promise<void>;
  deleteTask: (id: string, userId?: string) => Promise<void>;
  executeEvolution: (id: string, command: TaskEvolutionCommand, userId?: string) => Promise<Task>;
};

export const useTaskStore = create<TaskStore>()((set, get) => ({
  tasks: [],
  hasLoadedTasks: false,
  isLoading: false,
  error: null,
  isCloudSyncing: false,
  lastLoadedUserId: null,
  clearTasks: () => {
    taskLoadVersion++;
    set({ tasks: [], hasLoadedTasks: false, error: null, lastLoadedUserId: null });
  },
  hydrateGuestTasks: () => {
    if (isDesktopRuntime()) {
      void useTaskStore.getState().syncTasks();
      return;
    }
    taskLoadVersion++;
    const tasks = readGuestTasks();
    set({ tasks, hasLoadedTasks: true, error: null, lastLoadedUserId: null, isLoading: false });
  },
  initializeTasks: (tasks, userId) =>
    set((state) => {
      if (state.hasLoadedTasks && state.lastLoadedUserId === userId) {
        return state;
      }

      return {
        tasks: tasks.map(normalizeTask),
        hasLoadedTasks: true,
        isLoading: false,
        error: null,
        lastLoadedUserId: userId,
      };
    }),
  migrateGuestTasksForAccount: (userId) => migrateGuestTasks(userId, ++taskLoadVersion),
  syncTasks: async (userId?: string): Promise<void> => {
    const version = ++taskLoadVersion;
    const isDesktop = isDesktopRuntime();
    if (!isDesktop && (!hasAppwritePublicEnv || !userId)) {
      const guestTasks = readGuestTasks();
      set({ tasks: guestTasks, hasLoadedTasks: true, error: null, lastLoadedUserId: null, isLoading: false });
      return;
    }

    const owner = userId ?? null;
    set((state) => ({
      hasLoadedTasks: state.hasLoadedTasks && state.lastLoadedUserId === owner,
      isLoading: isDesktop || state.lastLoadedUserId !== owner,
      error: null,
      tasks: state.lastLoadedUserId === owner ? state.tasks : [],
    }));
    const repository = getTaskRepository(userId);

    if (isDesktop) {
      try {
        const tasks = await repository.list();
        if (version === taskLoadVersion)
          set({
            tasks: tasks.map(normalizeTask),
            hasLoadedTasks: true,
            isLoading: false,
            error: null,
            lastLoadedUserId: userId ?? null,
          });
      } catch (error) {
        if (version === taskLoadVersion)
          set({ isLoading: false, error: error instanceof Error ? error.message : "无法加载本地任务列表。" });
      }
      return;
    }

    try {
      if (userId) await migrateGuestTasks(userId, version);
      if (version !== taskLoadVersion) return;
      const tasks = await repository.list();
      if (version === taskLoadVersion)
        set({
          tasks: tasks.map(normalizeTask),
          hasLoadedTasks: true,
          isLoading: false,
          error: null,
          lastLoadedUserId: userId ?? null,
        });
    } catch (error) {
      if (version === taskLoadVersion)
        set({ isLoading: false, error: error instanceof Error ? error.message : "无法同步任务列表。" });
    }
  },
  syncCloudTasks: async (userId) => {
    if (!isDesktopRuntime() || !hasAppwritePublicEnv || !userId) throw new Error("请先登录桌面云端账户。");
    if (manualSync) {
      if (manualSync.accountId !== userId) throw new Error("另一个账户正在同步，请稍后重试。");
      return manualSync.promise;
    }
    const bridge = getDesktopBridge()!;
    const ensureWorkspace = async () => {
      const workspace = await bridge.workspace.get();
      const auth = (await bridge.auth.get()) as { user?: { id?: string } } | null;
      if (!workspace.syncEnabled || workspace.accountId !== userId || auth?.user?.id !== userId)
        throw new Error("云端连接已关闭或账户已切换，请在设置中重新连接。");
    };
    const run = async () => {
      set({ isCloudSyncing: true });
      try {
        let failed = 0;
        let processed = 0;
        let batches = 0;
        // Bound each user action even if edits keep arriving during the upload.
        do {
          await ensureWorkspace();
          const result = await flushDesktopSyncQueue(userId);
          failed = result.failed;
          processed = result.processed;
          batches++;
        } while (processed > 0 && failed === 0 && batches < MAX_MANUAL_SYNC_BATCHES);
        const remaining =
          batches === MAX_MANUAL_SYNC_BATCHES ? await bridge.syncQueue.list({ accountId: userId, limit: 1 }) : [];
        await ensureWorkspace();
        const since = await bridge.syncQueue?.checkpoint?.({ accountId: userId });
        const { applyDownload, downloadIssues } = bridge.syncQueue ?? {};
        const knownIssues = applyDownload && downloadIssues ? await downloadIssues({ accountId: userId }) : undefined;
        const {
          tasks: remoteTasks,
          watermark,
          issues,
        } = knownIssues
          ? await pullDesktopSyncRecords(since, userId, knownIssues)
          : await pullDesktopSyncRecords(since, userId);
        await ensureWorkspace();
        let issueCount = 0;
        if (applyDownload && knownIssues) {
          issueCount = await applyDownload({ accountId: userId, tasks: remoteTasks, watermark, issues: issues ?? [] });
        } else {
          await new DesktopTaskRepository(userId).importRemoteTasks(remoteTasks, userId, watermark);
        }
        await ensureWorkspace();
        await get().syncTasks(userId);
        if (get().error) throw new Error(get().error!);
        window.dispatchEvent(new CustomEvent("taskflow:tasks-refreshed", { detail: { accountId: userId } }));
        const conflicts = await bridge.syncQueue?.conflicts?.({ accountId: userId });
        if (conflicts?.length)
          throw new Error(`有 ${conflicts.length} 项同步冲突，已保留本地修改。请打开“同步待处理”查看。`);
        if (failed) throw new Error(`已更新本地任务，仍有 ${failed} 项上传失败，请处理后手动重试。`);
        if (remaining.length) throw new Error("已更新本地任务，仍有待上传内容，请再次点击立即同步。");
        if (issueCount) throw new Error(`其余任务已同步。仍有 ${issueCount} 条云端记录待修复，请在设置中查看。`);
      } finally {
        set({ isCloudSyncing: false });
      }
    };
    const promise = run();
    manualSync = { accountId: userId, promise };
    try {
      await promise;
    } finally {
      if (manualSync?.promise === promise) manualSync = null;
    }
  },
  restoreBackups: async (backups, userId) => {
    if (isDesktopRuntime() || (hasAppwritePublicEnv && userId))
      return getTaskRepository(userId).restoreBackups(backups, userId);

    const summary = createTaskRestoreSummary();
    const tasks = readGuestTasks();
    const existing = new Map(tasks.map((task) => [task.id, task]));
    const restored: GuestTask[] = [];
    const updatedAt = new Date().toISOString();
    for (const backup of backups) {
      const task = existing.get(backup.id);
      if (!task) {
        restored.push({ ...backup, updatedAt, restoredFromBackup: true });
        summary.restored++;
      } else {
        summary[sameTaskBackupContent(task, backup) ? "unchanged" : "conflict"]++;
      }
    }
    if (restored.length) {
      const next = [...restored, ...tasks];
      writeGuestTasks(next);
      set({ tasks: next, hasLoadedTasks: true, lastLoadedUserId: null, error: null });
    }
    return summary;
  },
  createTaskAsync: async (input, userId, idempotencyKey) => {
    if (!userId && !isDesktopRuntime()) {
      const task = createGuestTask(input);
      set((state) => {
        const tasks = [task, ...state.tasks];
        writeGuestTasks(tasks);
        return { tasks, error: null };
      });
      return task.id;
    }

    const versionAtSubmit = taskLoadVersion;
    const ownerAtSubmit = get().lastLoadedUserId;
    const options = userId && idempotencyKey ? { confirmation: { accountId: userId, idempotencyKey } } : undefined;
    const createdTask = normalizeTask(await getTaskRepository(userId).create(input, options));
    set((state) => {
      // A late creation may finish after logout or while another account is loading.
      const sameWorkspace = versionAtSubmit === taskLoadVersion && ownerAtSubmit === state.lastLoadedUserId;
      const refreshedSameAccount = Boolean(userId) && state.lastLoadedUserId === userId && !state.isLoading;
      if (!sameWorkspace && !refreshedSameAccount) return state;
      if (state.tasks.some((task) => task.id === createdTask.id)) return state;
      return { tasks: [createdTask, ...state.tasks], error: null };
    });
    return createdTask.id;
  },
  executeEvolution: async (id, command, userId) => {
    if (command.action.type === "transfer_branch") {
      if (!userId && !isDesktopRuntime()) {
        let source: Task | undefined;
        set((state) => {
          const current = state.tasks.find((task) => task.id === id);
          if (!current) throw new Error("任务不存在。");
          const result = transferTaskBranch(current, command, new Date().toISOString());
          source = result.source;
          if (!result.task) return state;
          if (state.tasks.some((task) => task.id === result.task!.id)) throw new Error("新任务标识已被使用。");
          const tasks = [result.task, ...state.tasks.map((task) => (task.id === id ? result.source : task))];
          writeGuestTasks(tasks);
          return { tasks, error: null };
        });
        return source!;
      }
      const result = await getTaskRepository(userId).transferBranch(id, command);
      set((state) => ({
        tasks:
          result.task && !result.task.deletedAt
            ? replaceKnownTask(replaceKnownTask(state.tasks, result.source), result.task)
            : replaceKnownTask(state.tasks, result.source),
        error: null,
      }));
      if (typeof window !== "undefined")
        window.dispatchEvent(new CustomEvent("taskflow:task-transferred", { detail: { accountId: userId ?? null } }));
      return result.source;
    }
    if (!userId && !isDesktopRuntime()) {
      let updated: Task | undefined;
      set((state) => {
        const current = state.tasks.find((task) => task.id === id);
        if (!current) throw new Error("任务不存在。");
        updated = executeTaskEvolution(current, command, new Date().toISOString());
        if (updated === current) return state;
        const tasks = state.tasks.map((task) => (task.id === id ? updated! : task));
        writeGuestTasks(tasks);
        return { tasks, error: null };
      });
      return updated!;
    }
    const updated = normalizeTask(await getTaskRepository(userId).executeEvolution(id, command));
    set((state) => ({ tasks: replaceKnownTask(state.tasks, updated), error: null }));
    return updated;
  },
  updateTask: async (id, input, userId) => {
    if (!userId && !isDesktopRuntime()) {
      set((state) => {
        const tasks = state.tasks.map((task) => (task.id === id ? updateGuestTask(task, input) : task));
        writeGuestTasks(tasks);
        return { tasks, error: null };
      });
      return;
    }

    const repository = getTaskRepository(userId);
    const updatedTask = normalizeTask(
      await repository.update(id, input).catch(async (error: unknown) => {
        // HTTP and Electron IPC both lose the typed conflict. Re-read only this task, then
        // compare it with the original draft. Desktop reads stay entirely in SQLite.
        if (input.editBase && (isDesktopRuntime() || (error instanceof ApiRequestError && error.status === 409))) {
          const current = await repository.get(id).catch(() => null);
          if (current) mergeOrdinaryTaskEdit(current, input);
        }
        throw error;
      }),
    );
    set((state) => ({
      tasks: replaceKnownTask(state.tasks, updatedTask),
      error: null,
    }));
  },
  updateTaskStatus: async (id, status, userId) => {
    if (!userId && !isDesktopRuntime()) {
      set((state) => {
        const tasks = state.tasks.map((task) => (task.id === id ? updateGuestTaskStatus(task, status) : task));
        writeGuestTasks(tasks);
        return { tasks, error: null };
      });
      return;
    }

    const updatedTask = normalizeTask(await getTaskRepository(userId).updateStatus(id, status));
    set((state) => ({
      tasks: replaceKnownTask(state.tasks, updatedTask),
      error: null,
    }));
  },
  deleteTask: async (id, userId) => {
    if (!userId && !isDesktopRuntime()) {
      set((state) => {
        const tasks = state.tasks.filter((task) => task.id !== id);
        writeGuestTasks(tasks);
        return { tasks, error: null };
      });
      return;
    }

    await getTaskRepository(userId).delete(id);
    set((state) => ({ tasks: state.tasks.filter((task) => task.id !== id), error: null }));
  },
}));

async function migrateGuestTasks(accountId: string, version: number) {
  for (const task of readGuestTasks()) {
    if (version !== taskLoadVersion) return;
    if (task.restoredFromBackup) {
      const status = await remoteTaskRepository.restoreBackup(parseTaskBackupRecord(task), accountId);
      if (status === "conflict") throw new Error("还原的访客任务与云端任务冲突，已保留本地记录。");
    } else {
      await remoteTaskRepository.migrateGuestTask(accountId, task.id, taskToFormValues(task));
    }
    if (version !== taskLoadVersion) return;

    const remaining = readGuestTasks();
    const current = remaining.find((candidate) => candidate.id === task.id);
    if (!current) continue;
    if (!sameTaskContent(current, task))
      throw new Error("访客任务在迁移期间已有修改，已保留本地记录，请核对云端任务。");
    writeGuestTasks(remaining.filter((candidate) => candidate.id !== task.id));
  }
}

function createGuestTask(input: TaskFormValues): Task {
  assertTaskEvolutionProjection(input);
  const now = new Date().toISOString();
  const task: Task = {
    id: crypto.randomUUID(),
    title: input.title,
    description: input.description,
    status: input.status,
    priority: input.priority,
    tags: parseTagsInput(input.tags),
    dueDate: input.dueDate || undefined,
    plannedDate: input.plannedDate || undefined,
    createdAt: now,
    updatedAt: now,
    completedAt: input.status === "done" ? now : undefined,
  };
  return input.evolution ? projectTaskEvolution(task, restoreTaskEvolution(input.evolution, task.id), now) : task;
}

function updateGuestTask(task: Task, values: TaskFormValues): Task {
  const input = mergeOrdinaryTaskEdit(task, values);
  assertOrdinaryTaskEdit(task, input);
  const updatedAt = new Date().toISOString();
  return {
    ...task,
    title: input.title,
    description: input.description,
    status: input.status,
    priority: input.priority,
    tags: parseTagsInput(input.tags),
    dueDate: input.dueDate || undefined,
    plannedDate: input.plannedDate === undefined ? task.plannedDate : input.plannedDate || undefined,
    updatedAt,
    completedAt: input.status === "done" ? (task.completedAt ?? updatedAt) : undefined,
  };
}

function updateGuestTaskStatus(task: Task, status: Task["status"]): Task {
  assertOrdinaryTaskEdit(task, { title: task.title, status });
  const updatedAt = new Date().toISOString();
  return {
    ...task,
    status,
    updatedAt,
    completedAt: status === "done" ? (task.completedAt ?? updatedAt) : undefined,
  };
}

function taskToFormValues(task: Task): TaskFormValues {
  return {
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    tags: task.tags.join(", "),
    dueDate: task.dueDate ?? "",
    plannedDate: task.plannedDate,
    ...(task.evolution ? { evolution: task.evolution } : {}),
  };
}

type GuestTask = Task & { restoredFromBackup?: true };

export function readGuestTasks(): GuestTask[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = window.sessionStorage.getItem(GUEST_TASKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(normalizeTask) : [];
  } catch {
    return [];
  }
}

function writeGuestTasks(tasks: Task[]) {
  if (typeof window === "undefined") return;

  try {
    if (tasks.length) window.sessionStorage.setItem(GUEST_TASKS_STORAGE_KEY, JSON.stringify(tasks));
    else window.sessionStorage.removeItem(GUEST_TASKS_STORAGE_KEY);
  } catch {
    throw new Error("本地保存失败，任务尚未保存。请检查浏览器存储空间后重试。");
  }
}

function normalizeTask(task: Task): Task {
  return { ...task, tags: task.tags ?? [] };
}

function replaceKnownTask(tasks: Task[], updated: Task): Task[] {
  return tasks.some((task) => task.id === updated.id)
    ? tasks.map((task) => (task.id === updated.id ? updated : task))
    : [updated, ...tasks];
}
