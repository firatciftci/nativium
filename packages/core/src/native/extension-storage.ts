import Native from "#web/extension-storage.native";
import type { ExtensionValue } from "./extension-values.ts";
import { checkValue, readValue } from "./extension-values.ts";

export type { ExtensionValue } from "./extension-values.ts";

export class ExtensionStorage {
  get supported(): boolean {
    return Native.supported;
  }

  get(key: string): ExtensionValue | undefined {
    return readValue(Native.get(key));
  }

  set(key: string, value: ExtensionValue): void {
    Native.set(key, checkValue(value));
  }

  delete(key: string): void {
    Native.delete(key);
  }

  keys(): Array<string> {
    return Native.keys();
  }

  reloadWidgets(kind = ""): void {
    Native.reloadWidgets(kind);
  }
}

export const extensionStorage: ExtensionStorage = new ExtensionStorage();
