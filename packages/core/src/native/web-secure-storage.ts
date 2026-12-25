import type {
  SecureStorageGetOptions,
  SecureStorageSetOptions,
} from "./secure-storage.ts";
import { WriteQueue } from "./write-queue.ts";

export type {
  SecureStorageGetOptions,
  SecureStorageSetOptions,
} from "./secure-storage.ts";

type Sealed = { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer };

const DATABASE = "nativium-secure-storage";
const VALUES = "values";
const KEYS = "keys";

async function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => {
      resolve(request.result);
    });
    request.addEventListener("error", () => {
      reject(request.error ?? new DOMException("", "UnknownError"));
    });
  });
}

async function open(): Promise<IDBDatabase> {
  const request = indexedDB.open(DATABASE, 1);
  request.addEventListener("upgradeneeded", () => {
    request.result.createObjectStore(VALUES);
    request.result.createObjectStore(KEYS);
  });
  return settled(request);
}

export class SecureStorage {
  #database: Promise<IDBDatabase> | null = null;
  #key: Promise<CryptoKey> | null = null;
  readonly #writes = new WriteQueue();

  async #store(
    name: string,
    mode: IDBTransactionMode,
  ): Promise<IDBObjectStore> {
    if (!this.supported)
      throw new DOMException(
        "secure storage needs IndexedDB and a secure context",
        "NotSupportedError",
      );
    this.#database ??= open();
    const database = await this.#database;
    return database.transaction(name, mode).objectStore(name);
  }

  async #storedKey(): Promise<CryptoKey | undefined> {
    const store = await this.#store(KEYS, "readonly");
    return (await settled(store.get("aes"))) as CryptoKey | undefined;
  }

  async #createKey(): Promise<CryptoKey> {
    const found = await this.#storedKey();
    if (found != null) return found;
    const created = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const store = await this.#store(KEYS, "readwrite");
    try {
      await settled(store.add(created, "aes"));
      return created;
    } catch {
      const raced = await this.#storedKey();
      if (raced == null) throw new DOMException("", "UnknownError");
      return raced;
    }
  }

  async #cryptoKey(): Promise<CryptoKey> {
    this.#key ??= this.#createKey();
    return this.#key;
  }

  get supported(): boolean {
    return typeof indexedDB !== "undefined" && globalThis.isSecureContext;
  }

  get authenticationSupported(): boolean {
    return false;
  }

  async get(
    key: string,
    options?: SecureStorageGetOptions,
  ): Promise<string | null> {
    void options?.prompt;
    const writes = this.#writes.pending(key);
    if (writes != null) await writes;
    const store = await this.#store(VALUES, "readonly");
    const sealed = (await settled(store.get(key))) as Sealed | undefined;
    if (sealed == null) return null;
    const data = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.iv },
      await this.#cryptoKey(),
      sealed.data,
    );
    return new TextDecoder().decode(data);
  }

  async set(
    key: string,
    value: string,
    options?: SecureStorageSetOptions,
  ): Promise<void> {
    if (options?.requireAuthentication === true)
      throw new DOMException(
        "this browser can't require authentication to read a value",
        "NotSupportedError",
      );
    await this.#writes.add(key, async () => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        await this.#cryptoKey(),
        new TextEncoder().encode(value),
      );
      const store = await this.#store(VALUES, "readwrite");
      await settled(store.put({ iv, data } satisfies Sealed, key));
    });
  }

  async delete(key: string): Promise<void> {
    await this.#writes.add(key, async () => {
      const store = await this.#store(VALUES, "readwrite");
      await settled(store.delete(key));
    });
  }
}

export const secureStorage: SecureStorage = new SecureStorage();
