import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import {
  appwriteAssistantSessionsTableId,
  appwriteDatabaseId,
  appwriteTasksTableId,
  hasAppwriteAuthEnv,
} from "@/shared/lib/appwrite/env";
import { appwriteFetch, AppwriteRequestError } from "@/shared/lib/appwrite/request";
import { DeepSeekKeyStorageError } from "./deepseek-storage-error";

const tableId = process.env.APPWRITE_DEEPSEEK_KEYS_TABLE_ID?.trim();
const encryptionKey = process.env.ASSISTANT_KEY_ENCRYPTION_KEY?.trim();
const admin = { useAdminKey: true };
const algorithm = "aes-256-gcm";
const version = "v1";

function storage() {
  if (
    !hasAppwriteAuthEnv ||
    !appwriteDatabaseId ||
    !tableId ||
    tableId === appwriteTasksTableId ||
    tableId === appwriteAssistantSessionsTableId ||
    !encryptionKey ||
    !/^[0-9a-f]{64}$/i.test(encryptionKey)
  )
    throw new DeepSeekKeyStorageError("key_storage_not_configured");

  return {
    table: `/tablesdb/${encodeURIComponent(appwriteDatabaseId)}/tables/${encodeURIComponent(tableId)}/rows`,
    key: Buffer.from(encryptionKey, "hex"),
  };
}

function rowPath(table: string, accountId: string) {
  const id = createHash("sha256").update(`deepseek-key:${accountId}`).digest("hex").slice(0, 32);
  return `${table}/${id}`;
}

function associatedData(accountId: string) {
  return Buffer.from(`taskflow:deepseek-key:${version}:${accountId}`);
}

function isMissingRow(error: unknown) {
  return error instanceof AppwriteRequestError && error.status === 404 && error.type === "row_not_found";
}

async function readEncryptedKey(path: string) {
  try {
    return await appwriteFetch<{ encryptedKey: string }>({ ...admin, path });
  } catch (error) {
    if (isMissingRow(error)) return null;
    throw error;
  }
}

export async function hasDeepSeekKey(accountId: string) {
  try {
    await appwriteFetch({
      ...admin,
      path: rowPath(storage().table, accountId),
      searchParams: { queries: [JSON.stringify({ method: "select", values: ["$id"] })] },
    });
    return true;
  } catch (error) {
    if (isMissingRow(error)) return false;
    throw error;
  }
}

export async function readDeepSeekKey(accountId: string) {
  const { table, key } = storage();
  const row = await readEncryptedKey(rowPath(table, accountId));
  if (!row) return null;

  const [format, nonce, tag, ciphertext, extra] =
    typeof row.encryptedKey === "string" ? row.encryptedKey.split(".") : [];
  if (format !== version || !nonce || !tag || !ciphertext || extra !== undefined) {
    throw new DeepSeekKeyStorageError("key_unreadable");
  }
  const iv = Buffer.from(nonce, "base64url");
  if (iv.length !== 12) throw new DeepSeekKeyStorageError("key_unreadable");
  try {
    const decipher = createDecipheriv(algorithm, key, iv, { authTagLength: 16 });
    decipher.setAAD(associatedData(accountId));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new DeepSeekKeyStorageError("key_unreadable");
  }
}

export async function saveDeepSeekKey(accountId: string, apiKey: string) {
  const { table, key } = storage();
  const nonce = randomBytes(12);
  const cipher = createCipheriv(algorithm, key, nonce);
  cipher.setAAD(associatedData(accountId));
  const ciphertext = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
  const encryptedKey = [
    version,
    ...[nonce, cipher.getAuthTag(), ciphertext].map((value) => value.toString("base64url")),
  ].join(".");
  await appwriteFetch({
    ...admin,
    path: rowPath(table, accountId),
    method: "PUT",
    body: { data: { encryptedKey }, permissions: [] },
  });
}

export async function removeDeepSeekKey(accountId: string) {
  try {
    await appwriteFetch({ ...admin, path: rowPath(storage().table, accountId), method: "DELETE" });
  } catch (error) {
    if (!isMissingRow(error)) throw error;
  }
}
