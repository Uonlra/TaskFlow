import "server-only";

import { createHash } from "node:crypto";
import type { z } from "zod";

import { appwriteAssistantSessionsTableId, appwriteDatabaseId } from "@/shared/lib/appwrite/env";
import { AppwriteRequestError, appwriteFetch } from "@/shared/lib/appwrite/request";
import { runAppwriteTransaction } from "@/shared/lib/appwrite/task-transaction";

import { cloudSessionSchema, type sessionWriteSchema } from "./session-snapshot";

type SessionRow = { revision: string; payload: string };
const admin = { useAdminKey: true };

function sessionPath(accountId: string) {
  const id = createHash("sha256").update(`assistant-session:${accountId}`).digest("hex").slice(0, 32);
  const rows = `/tablesdb/${encodeURIComponent(appwriteDatabaseId!)}/tables/${encodeURIComponent(appwriteAssistantSessionsTableId!)}/rows`;
  return { id, rows, row: `${rows}/${id}` };
}

export async function readCloudSessionRevision(accountId: string) {
  try {
    const row = await appwriteFetch<Pick<SessionRow, "revision">>({
      path: sessionPath(accountId).row,
      ...admin,
      searchParams: { queries: [JSON.stringify({ method: "select", values: ["revision"] })] },
    });
    return cloudSessionSchema.shape.revision.parse(row.revision);
  } catch (error) {
    if (error instanceof AppwriteRequestError && error.type === "row_not_found") return null;
    throw error;
  }
}

export async function readCloudSession(accountId: string) {
  try {
    const row = await appwriteFetch<SessionRow>({ path: sessionPath(accountId).row, ...admin });
    return cloudSessionSchema.parse({ revision: row.revision, snapshot: JSON.parse(row.payload) });
  } catch (error) {
    if (error instanceof AppwriteRequestError && error.type === "row_not_found") return null;
    throw error;
  }
}

export async function writeCloudSession(accountId: string, write: z.infer<typeof sessionWriteSchema>) {
  const { id, rows, row } = sessionPath(accountId);
  const data = { revision: write.revision, payload: JSON.stringify(write.snapshot) };
  try {
    if (write.baseRevision === null) {
      await appwriteFetch({ path: rows, method: "POST", ...admin, body: { rowId: id, data, permissions: [] } });
    } else {
      await runAppwriteTransaction(admin, async (transactionId) => {
        // Stage before reading the committed revision so concurrent changes invalidate the commit.
        await appwriteFetch({ path: row, method: "PATCH", ...admin, body: { transactionId, data } });
        const current = await appwriteFetch<SessionRow>({ path: row, ...admin });
        if (current.revision !== write.baseRevision || current.revision === write.revision) {
          throw new AppwriteRequestError(409, "会话版本已变更。");
        }
      });
    }
  } catch (error) {
    if (!(error instanceof AppwriteRequestError) || error.status !== 409) throw error;
    const current = await readCloudSession(accountId);
    if (current?.revision !== write.revision || JSON.stringify(current.snapshot) !== data.payload) throw error;
  }
  return write.revision;
}
