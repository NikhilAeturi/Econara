type SigningKey = { publicKey: string; privateKey: CryptoKey };

function inKeyStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore, receive: (result: T) => void) => void) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open("econara-signing", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => reject(new Error("Browser signing storage is unavailable."));
    open.onsuccess = () => {
      const database = open.result;
      const transaction = database.transaction("keys", mode);
      let result: T;
      transaction.oncomplete = () => { database.close(); resolve(result); };
      transaction.onabort = () => { database.close(); reject(new Error("Unable to access the browser signing key.")); };
      action(transaction.objectStore("keys"), (value) => { result = value; });
    };
  });
}

function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function readKey(slot: string): Promise<SigningKey | undefined> {
  return inKeyStore("readonly", (store, receive) => {
    const read = store.get(slot);
    read.onsuccess = () => receive(read.result);
  });
}

export async function signingKeyFor(identity: string, publicKey: string): Promise<SigningKey | undefined> {
  const original = await readKey(identity);
  if (original?.publicKey === publicKey) return original;
  return readKey(`${identity}/public/${publicKey}`);
}

export async function createSigningKey(identity: string, retiredKeyId?: string): Promise<SigningKey> {
  const slot = retiredKeyId ? `${identity}/replacement/${retiredKeyId}` : identity;
  const current = await readKey(slot);
  if (current) return current;
  const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  const publicKey = hex(await crypto.subtle.exportKey("raw", pair.publicKey));
  const key = { publicKey, privateKey: pair.privateKey };
  return inKeyStore("readwrite", (store, receive) => {
    const read = store.get(slot);
    read.onsuccess = () => {
      const existing = read.result as SigningKey | undefined;
      if (existing) receive(existing);
      else {
        store.put(key, slot);
        if (retiredKeyId) store.put(key, `${identity}/public/${publicKey}`);
        receive(key);
      }
    };
  });
}

export async function signCommitment(key: SigningKey, message: string) {
  return hex(await crypto.subtle.sign("Ed25519", key.privateKey, new TextEncoder().encode(message)));
}
