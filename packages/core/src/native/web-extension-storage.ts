import type { ExtensionValue } from "./extension-values.ts";
import { checkValue, readValue } from "./extension-values.ts";

export type { ExtensionValue } from "./extension-values.ts";

const PREFIX = "nativium.extensionStorage.";

export class ExtensionStorage {
  get supported(): boolean {
    return false;
  }

  get(key: string): ExtensionValue | undefined {
    const text = localStorage.getItem(PREFIX + key);
    return text == null ? undefined : readValue(JSON.parse(text));
  }

  set(key: string, value: ExtensionValue): void {
    localStorage.setItem(PREFIX + key, JSON.stringify(checkValue(value)));
  }

  delete(key: string): void {
    localStorage.removeItem(PREFIX + key);
  }

  keys(): Array<string> {
    const keys: Array<string> = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(PREFIX) === true) keys.push(key.slice(PREFIX.length));
    }
    return keys;
  }

  reloadWidgets(_kind = ""): void {}
}

export const extensionStorage: ExtensionStorage = new ExtensionStorage();
