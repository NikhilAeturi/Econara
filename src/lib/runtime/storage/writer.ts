import { DatabaseSync } from "node:sqlite";

export class StorageBusyError extends Error {
  readonly code = "ECONARA_STORAGE_BUSY";

  constructor() {
    super("The data directory is owned by another Econara writer.");
  }
}

/** Keep the SQLite write transaction open for the lifetime of the storage owner. */
export function acquireStorageWriter(lockPath: string): DatabaseSync {
  const connection = new DatabaseSync(lockPath);
  try {
    connection.exec("BEGIN IMMEDIATE");
    return connection;
  } catch (error) {
    connection.close();
    if (typeof error === "object" && error && "errcode" in error &&
        typeof error.errcode === "number" && ((error.errcode & 0xff) === 5 || (error.errcode & 0xff) === 6)) {
      throw new StorageBusyError();
    }
    throw error;
  }
}
