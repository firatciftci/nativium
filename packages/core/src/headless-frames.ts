import { runInNewContext } from "node:vm";
import { decode, encode } from "./dom/frame-wire.ts";

export type HeadlessFrame = {
  readonly url: string;
  readonly attributes: Map<string, string>;
  readonly messages: Array<{ data: unknown; targetOrigin: string }>;
  readonly policies: Array<string>;
  readonly sandbox: string | null;
  readonly loads: number;
  readonly origin: string;
  reply: (data: unknown, origin?: string) => void;
  open: (url: string) => void;
};

type Send = (type: string, detail: Record<string, unknown> | null) => void;

function configOf(html: string): {
  attributes: Array<[string, string]>;
  key: string;
  policies: Array<string>;
} {
  const raw = /data-config="([^"]*)"/.exec(html)?.[1] ?? "{}";
  return JSON.parse(raw.replaceAll("&quot;", '"').replaceAll("&amp;", "&")) as {
    attributes: Array<[string, string]>;
    key: string;
    policies: Array<string>;
  };
}

export class FrameStub implements HeadlessFrame {
  private readonly key: string;
  private readonly send: Send;
  private turn = 0;
  isOpen = true;
  readonly node: number;
  readonly url: string;
  readonly attributes: Map<string, string>;
  readonly messages: Array<{ data: unknown; targetOrigin: string }> = [];
  readonly policies: Array<string>;
  sandbox: string | null = null;
  loads = 0;

  constructor(node: number, { page }: { page: Array<string> }, send: Send) {
    const [url = "", html = ""] = page;
    const config = configOf(html);
    this.node = node;
    this.url = url;
    this.attributes = new Map(config.attributes);
    this.key = config.key;
    this.policies = [...config.policies];
    this.send = send;
    setTimeout(() => {
      this.shell({ type: "ready" });
      this.load();
    }, 0);
  }

  private load(): void {
    this.loads += 1;
    this.sandbox = this.attributes.get("sandbox") ?? null;
    this.shell({ type: "load", turn: this.turn });
  }

  private shell(detail: Record<string, unknown>): void {
    if (!this.isOpen) return;
    this.send("message", {
      data: JSON.stringify({ ...detail, key: this.key }),
    });
  }

  get origin(): string {
    if (this.sandbox?.split(" ").includes("allow-same-origin") === false)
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
          if (name !== "src" && name !== "srcdoc") return;
          this.turn += 1;
          setTimeout(() => this.load(), 0);
        },
        restrict: (policy: string) => {
          this.policies.push(policy);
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
