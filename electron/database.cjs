const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

const { app, safeStorage } = require("electron");
const Database = require("better-sqlite3-multiple-ciphers");
const { initializeTaskTables } = require("./task-tables.cjs");

const DATABASE_FILENAME = "taskflow.sqlite";
const DATABASE_KEY_FILENAME = "taskflow.sqlite.key";

let database;

async function waitForWindowsKeyPersistence() {
  if (process.platform !== "win32") return;
  // Electron 45's asynchronous Windows encryptor stores its DPAPI-wrapped
  // master key in Local State. Its first preference write is delayed; accepting
  // tasks before that write makes an early forced exit lose access to the DB.
  const statePath = path.join(app.getPath("userData"), "Local State");
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const state = JSON.parse(await fs.readFile(statePath, "utf8"));
      if (state.os_crypt?.encrypted_key) return;
    } catch (error) {
      if (error?.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    }
    await delay(250);
  }
  throw new Error("系统安全存储尚未完成初始化，请稍后重新打开应用。已有数据不会被清除。");
}

async function readOrCreateDatabaseKey(keyPath) {
  const encryptionAvailable = await safeStorage.isAsyncEncryptionAvailable();

  if (!encryptionAvailable) {
    throw new Error("系统安全存储暂不可用，无法初始化本地任务数据库。");
  }

  try {
    const encryptedKey = await fs.readFile(keyPath);
    const decrypted = await safeStorage.decryptStringAsync(encryptedKey);

    if (decrypted.shouldReEncrypt) {
      const rotatedKey = await safeStorage.encryptStringAsync(decrypted.result);
      await fs.writeFile(keyPath, rotatedKey, { mode: 0o600 });
    }

    return Buffer.from(decrypted.result, "base64");
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw new Error("本地数据库密钥无法解密，请检查当前 Windows 用户会话。", { cause: error });
    }
  }

  const key = crypto.randomBytes(32);
  const encryptedKey = await safeStorage.encryptStringAsync(key.toString("base64"));
  await waitForWindowsKeyPersistence();
  await fs.writeFile(keyPath, encryptedKey, { mode: 0o600 });
  return key;
}

async function initializeDatabase() {
  if (database) {
    return database;
  }

  const userDataPath = app.getPath("userData");
  await fs.mkdir(userDataPath, { recursive: true });

  const databasePath = path.join(userDataPath, DATABASE_FILENAME);
  const keyPath = path.join(userDataPath, DATABASE_KEY_FILENAME);
  const key = await readOrCreateDatabaseKey(keyPath);
  const connection = new Database(databasePath);

  try {
    connection.pragma("cipher='sqlcipher'");
    connection.pragma("legacy=4");
    connection.key(key);
    connection.pragma("journal_mode = WAL");
    connection.pragma("foreign_keys = ON");
    initializeTaskTables(connection);
    database = connection;
    return database;
  } catch (error) {
    connection.close();
    throw new Error("本地任务数据库初始化失败。", { cause: error });
  }
}

function getDatabase() {
  if (!database) {
    throw new Error("本地任务数据库尚未初始化。");
  }

  return database;
}

function closeDatabase() {
  if (database?.open) {
    database.close();
  }

  database = undefined;
}

module.exports = {
  closeDatabase,
  getDatabase,
  initializeDatabase,
};
