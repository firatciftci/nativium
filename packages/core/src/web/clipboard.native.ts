import { defineHostModule as defineModule } from "#native/module";

export interface ClipboardItem {
  type: string;
  data: ArrayBuffer;
}

export interface ClipboardHost {
  write(items: Array<ClipboardItem>): void;
  read(): Promise<Array<ClipboardItem> | null>;
}

export default defineModule<ClipboardHost>("sn.clipboard", {});
