import "@/styles/task-detail.css";
import "@/styles/task-components.css";
import "@/styles/tasks.css";

import type { ReactNode } from "react";
import { TaskAssistantWorkspace } from "@/features/assistant/task-assistant-workspace";

export default function TasksLayout({ children }: { children: ReactNode }) {
  if (process.env.NEXT_PUBLIC_TASK_ASSISTANT_PREVIEW === "1") {
    return <TaskAssistantWorkspace>{children}</TaskAssistantWorkspace>;
  }
  return children;
}
