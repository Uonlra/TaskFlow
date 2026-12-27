import "server-only";

import type { TaskPageInitialData } from "@/features/tasks/types/task.types";
import { getCurrentAccount } from "@/shared/lib/appwrite/server";
import { getAppwriteSessionSecret } from "@/shared/lib/appwrite/session";
import { listTasksPage } from "@/shared/lib/appwrite/tasks";
import { DEFAULT_TASK_FILTERS, getTaskListDay, parseTaskPageParam } from "@/features/tasks/utils/task-list-query";
import type { TaskFilters } from "@/features/tasks/types/task-filters";

export async function getTaskPageInitialData(
  filters: TaskFilters = DEFAULT_TASK_FILTERS,
  pageValue?: string,
): Promise<TaskPageInitialData | null> {
  const sessionSecret = await getAppwriteSessionSecret();

  if (!sessionSecret) {
    return null;
  }

  try {
    const pageNumber = parseTaskPageParam(pageValue ?? null);
    const asOf = getTaskListDay();
    const accountPromise = getCurrentAccount(sessionSecret);
    const pagePromise = listTasksPage(sessionSecret, filters, pageNumber, undefined, undefined, asOf);
    const [account, page] = await Promise.all([accountPromise, pagePromise]);

    return {
      userId: account.$id,
      asOf,
      requestedPage: pageNumber,
      ...page,
    };
  } catch {
    return null;
  }
}
