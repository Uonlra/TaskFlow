"use client";

import { createContext, useContext, useEffect, type RefObject } from "react";

export type ActiveTaskList = { accountId: string; reload: () => Promise<boolean> };
export const TaskListReloadContext = createContext<RefObject<ActiveTaskList | null> | null>(null);

/** Refresh the displayed query, including its current filters, after an assistant save. */
export function useRegisterTaskListReload(accountId: string | undefined, reload: () => Promise<boolean>) {
  const activeListRef = useContext(TaskListReloadContext);
  useEffect(() => {
    if (!activeListRef || !accountId) return;
    const registration = { accountId, reload };
    activeListRef.current = registration;
    return () => {
      if (activeListRef.current === registration) activeListRef.current = null;
    };
  }, [activeListRef, accountId, reload]);
}
