export type { TaskPriority, TaskStatus } from "./task-values";

import type { TaskPriority, TaskStatus } from "./task-values";
import type { TaskEvolution } from "./task-evolution.types";

export type Task = {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  tags: string[];
  dueDate?: string;
  plannedDate?: string;
  createdAt: string;
  updatedAt?: string;
  syncClientUpdatedAt?: string;
  deletedAt?: string;
  completedAt?: string;
  evolution?: TaskEvolution;
};

export type TaskCategoryCounts = {
  near: number;
  active: number;
  done: number;
  all: number;
  // Older cloud deployments omit this field.
  activeHigh?: number;
};

export type TaskListItem = Task & { hasEvolution?: true };

export type TaskPageInitialData = {
  userId: string;
  asOf?: string;
  requestedPage?: number;
  tasks: TaskListItem[];
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
  categoryCounts: TaskCategoryCounts;
  hasUnavailableTasks?: true;
};
