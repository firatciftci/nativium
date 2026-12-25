import Native from "#web/secure-storage.native";
import { WriteQueue } from "./write-queue.ts";

export type SecureStorageSetOptions = { requireAuthentication?: boolean };

export type SecureStorageGetOptions = { prompt?: string };

export class SecureStorage {
  readonly #writes = new WriteQueue();

  get supported(): boolean {
    return Native.supported;
  }

  get authenticationSupported(): boolean {
    return Native.supported && Native.canAuthenticate();
  }

  async get(
    key: string,
    options?: SecureStorageGetOptions,
  ): Promise<string | null> {
    const prompt = options?.prompt ?? "";
    const writes = this.#writes.pending(key);
    if (writes != null) await writes;
    return Native.get(key, prompt);
  }

  async set(
    key: string,
    value: string,
    options?: SecureStorageSetOptions,
  ): Promise<void> {
    const isProtected = options?.requireAuthentication === true;
    await this.#writes.add(key, async () =>
      Native.set(key, value, isProtected),
    );
  }

  async delete(key: string): Promise<void> {
    await this.#writes.add(key, async () => Native.delete(key));
  }
}

export const secureStorage: SecureStorage = new SecureStorage();
