import { closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { derivePublicKey, generateKeyPair, type KeyPair } from "./keys";

function readKey(path: string): KeyPair {
  const stat = lstatSync(path);
  if (!stat.isFile() || (stat.mode & 0o077) !== 0) {
    throw new Error("The ledger signing key must be a private regular file.");
  }
  const privateKey = readFileSync(path, "utf8").trim();
  return { privateKey, publicKey: derivePublicKey(privateKey) };
}

export function loadOrCreateLedgerKey(directory: string): KeyPair {
  const path = join(directory, "ledger-signing.key");
  try {
    return readKey(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, `.ledger-key-${randomUUID()}`);
  const key = generateKeyPair();
  const fd = openSync(temporary, "wx", 0o600);
  try {
    writeFileSync(fd, key.privateKey);
    fsyncSync(fd);
    try {
      linkSync(temporary, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return readKey(path);
      throw error;
    }
    const parent = openSync(directory, "r");
    try {
      fsyncSync(parent);
    } finally {
      closeSync(parent);
    }
    return key;
  } finally {
    closeSync(fd);
    unlinkSync(temporary);
  }
}
