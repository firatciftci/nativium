import { runInNewContext } from "node:vm";
import { decode, encode } from "./dom/frame-wire.ts";

export type HeadlessFrame = {
  readonly url: string;
  readonly attributes: Map<string, string>;
  readonly messages: Array<{ data: unknown; targetOrigin: string }>;
  readonly navigations: Array<string>;
  readonly loads: number;
  readonly origin: string;
  reply: (data: unknown, origin?: string) => void;
  open: (url: string) => void;
};

type Send = (type: string, detail: Record<string, unknown> | null) => void;

function configOf(html: string): {
  attributes: Array<[string, string]>;
  key: string;
} {
  const raw = /data-config="([^"]*)"/.exec(html)?.[1] ?? "{}";
  return JSON.parse(raw.replaceAll("&quot;", '"').replaceAll("&amp;", "&")) as {
    attributes: Array<[string, string]>;
    key: string;
  };
}

export class FrameStub implements HeadlessFrame {
  private readonly key: string;
  private readonly send: Send;
  isOpen = true;
  readonly node: number;
  readonly url: string;
  readonly attributes: Map<string, string>;
  readonly messages: Array<{ data: unknown; targetOrigin: string }> = [];
  readonly navigations: Array<string> = [];
  loads = 0;

  constructor(node: number, { page }: { page: Array<string> }, send: Send) {
    const [url = "", html = ""] = page;
    const config = configOf(html);
    this.node = node;
    this.url = url;
    this.attributes = new Map(config.attributes);
    this.key = config.key;
    this.send = send;
    setTimeout(() => {
      this.shell({ type: "ready" });
      this.load();
    }, 0);
  }

  private load(): void {
    this.loads += 1;
    this.shell({ type: "load" });
  }

  private shell(detail: Record<string, unknown>): void {
    if (!this.isOpen) return;
    this.send("message", {
      data: JSON.stringify({ ...detail, key: this.key }),
    });
  }

  get origin(): string {
    const sandbox = this.attributes.get("sandbox");
    if (sandbox?.split(" ").includes("allow-same-origin") === false)
      return "null";
    const src = this.attributes.get("src");
    if (src == null || this.attributes.has("srcdoc"))
      return new URL(this.url).origin;
    try {
      return new URL(src).origin;
    } catch {
      return "null";
    }
  }

  update(): { width: number; height: number } {
    return { width: 0, height: 0 };
  }

  async evaluate(): Promise<string> {
    return "";
  }

  run(script: string): void {
    runInNewContext(script, {
      __nativium: {
        post: (data: string, targetOrigin: string) => {
          if (targetOrigin !== "*" && targetOrigin !== this.origin) return;
          this.messages.push({ data: decode(data), targetOrigin });
        },
        set: (name: string, value: string | null) => {
          if (value == null) this.attributes.delete(name);
          else this.attributes.set(name, value);
          if (name === "src" || name === "srcdoc")
            setTimeout(() => this.load(), 0);
        },
        navigate: (url: string) => {
          this.navigations.push(url);
          setTimeout(() => this.load(), 0);
        },
      },
    });
  }

  reply(data: unknown, origin = this.origin): void {
    this.shell({ type: "message", data: encode(data), origin });
  }

  focus(): void {
    this.shell({ type: "focus" });
  }

  open(url: string): void {
    this.send("open", { url });
  }

  navigateTop(url: string): void {
    this.send("navigate", { url });
  }

  close(): void {
    this.isOpen = false;
  }
}
