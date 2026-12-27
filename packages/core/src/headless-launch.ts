import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileSystemRoot } from "./headless-file-system.ts";

type Emit = (event: string, detail: unknown) => void;

export type HeadlessLaunchFile = { path: string; name: string; type: string };

export type HeadlessLaunchRecord = {
  url: string;
  isShare: boolean;
  isLink: boolean;
  title: string;
  text: string;
  files: Array<HeadlessLaunchFile>;
  target: string;
};

export class HeadlessLaunch {
  private readonly emit: Emit;
  private next = 0;
  readonly pending: Array<HeadlessLaunchRecord> = [];

  constructor(emit: Emit) {
    this.emit = emit;
  }

  file(
    name: string,
    type: string,
    contents: string | Uint8Array,
  ): HeadlessLaunchFile {
    this.next += 1;
    const relative = `${this.next}/${name}`;
    const target = path.join(
      fileSystemRoot(),
      "origins",
      encodeURIComponent("nativium-launch"),
      "r",
      relative,
    );
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, contents);
    return { path: relative, name, type };
  }

  record(
    url: string,
    {
      files = [],
      share = null,
      isLink = files.length === 0 && share == null,
    }: {
      files?: Array<HeadlessLaunchFile>;
      share?: { title?: string; text?: string; target: object } | null;
      isLink?: boolean;
    } = {},
  ): HeadlessLaunchRecord {
    return {
      url,
      isShare: share != null,
      isLink,
      title: share?.title ?? "",
      text: share?.text ?? "",
      files,
      target: share == null ? "" : JSON.stringify(share.target),
    };
  }

  focus(record: HeadlessLaunchRecord): void {
    this.emit("focused", record);
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return { take: async () => this.pending.splice(0) };
  }
}
