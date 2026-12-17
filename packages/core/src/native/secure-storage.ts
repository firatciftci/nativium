import Native from "#web/secure-storage.native";

export type SecureStorageSetOptions = { requireAuthentication?: boolean };

export type SecureStorageGetOptions = { prompt?: string };

export class SecureStorage {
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
    return Native.get(key, options?.prompt ?? "");
  }

  async set(
    key: string,
    value: string,
    options?: SecureStorageSetOptions,
  ): Promise<void> {
    await Native.set(key, value, options?.requireAuthentication === true);
  }

  async delete(key: string): Promise<void> {
    await Native.delete(key);
  }
}

export const secureStorage: SecureStorage = new SecureStorage();
