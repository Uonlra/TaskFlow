"use client";

import { usePathname, useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useAuth } from "@/features/auth/providers/auth-provider";
import { useTaskStore } from "@/features/tasks/store/task-store";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";
import { requestJson } from "@/shared/lib/api/client";
import { assistantAccountHeader } from "./draft-contract";
import type { AssistantSearchPage, SearchAssistantTasks } from "./task-search-contract";
import { TaskAssistantBubble, type BubblePosition } from "./task-assistant-bubble";
import { TaskAssistantPanel } from "./task-assistant-panel";
import { TaskListReloadContext, type ActiveTaskList } from "./task-list-reload-context";
import { useAssistantAvailability } from "./use-assistant-availability";

export function TaskAssistantWorkspace({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { user, isConfigured, isLoading } = useAuth();
  const isDesktop = useDesktopRuntime();
  const accountId = useAssistantAvailability(isConfigured && !isLoading && !isDesktop ? user?.id : undefined);
  const activeList = useRef<ActiveTaskList | null>(null);

  const reload = async () => {
    if (activeList.current && activeList.current.accountId === accountId) return activeList.current.reload();
    // Saving from a detail page must invalidate any previously cached list before returning to it.
    router.refresh();
    return true;
  };

  return (
    <TaskListReloadContext.Provider value={activeList}>
      {children}
      {accountId && <AccountTaskAssistant key={accountId} accountId={accountId} onReload={reload} />}
    </TaskListReloadContext.Provider>
  );
}

function AccountTaskAssistant({ accountId, onReload }: { accountId: string; onReload: () => Promise<boolean> }) {
  const pathname = usePathname();
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  if (openedOn !== null && openedOn !== pathname) setOpenedOn(null);
  const open = openedOn !== null && openedOn === pathname;
  const [anchor, setAnchor] = useState<BubblePosition>();
  const trigger = useRef<HTMLButtonElement>(null);
  const createTask = useTaskStore((state) => state.createTaskAsync);
  const searchTasks: SearchAssistantTasks = (query, page, signal) =>
    requestJson<AssistantSearchPage>(
      `/api/assistant/task-search?${new URLSearchParams({ query, page: String(page) })}`,
      {
        headers: { [assistantAccountHeader]: accountId },
        signal,
        cache: "no-store",
      },
    );

  return createPortal(
    <>
      <TaskAssistantBubble
        open={open}
        onOpen={() => setOpenedOn(pathname)}
        onPositionChange={setAnchor}
        buttonRef={trigger}
      />
      <TaskAssistantPanel
        accountId={accountId}
        open={open}
        anchor={anchor}
        onClose={() => {
          setOpenedOn(null);
          requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
        }}
        onNavigate={() => setOpenedOn(null)}
        onCreate={(values, key) => createTask(values, accountId, key)}
        onSearch={searchTasks}
        onReload={onReload}
      />
    </>,
    document.body,
  );
}
