import { defineHostModule as defineModule } from "#native/module";

export interface ExtensionStorageHost {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  delete(key: string): void;
  keys(): Array<string>;
  reloadWidgets(kind: string): void;
}

export default defineModule<ExtensionStorageHost>("sn.extensionStorage", {});
