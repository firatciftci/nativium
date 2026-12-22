import { defineHostModule as defineModule } from "#native/module";

export interface SecureStorageHost {
  get(key: string, prompt: string): Promise<string | null>;
  set(key: string, value: string, isProtected: boolean): Promise<void>;
  delete(key: string): Promise<void>;
  canAuthenticate(): boolean;
}

export default defineModule<SecureStorageHost>("sn.secureStorage", {});
