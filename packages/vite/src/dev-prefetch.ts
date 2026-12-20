import type { HotPayload } from "vite";

type Invoke = { id: string; name?: string; data?: unknown };
type Answer =
  | {
      result?: {
        code?: unknown;
        imports?: Array<string>;
        cache?: true;
        url?: unknown;
        invalidate?: boolean;
      };
    }
  | undefined;

const IMPORT = /__vite_ssr_import__\("([^"]+)"/g;
const PREFIX = "sn-prefetch-";
export const WARM = "sn:warm";

function invokeOf(payload: HotPayload): Invoke | null {
  if (payload.type !== "custom" || payload.event !== "vite:invoke") return null;
  const data = payload.data as Invoke | null | undefined;
  return typeof data?.id === "string" ? data : null;
}

export function importsOf(code: string): Array<string> {
  const urls: Array<string> = [];
  for (const match of code.matchAll(IMPORT)) {
    const url = match[1] ?? "";
    if (url.startsWith("/")) urls.push(url);
  }
  return urls;
}

export class Prefetcher {
  private readonly answers = new Map<string, Answer>();
  private readonly waiting = new Map<string, Array<string>>();
  private readonly inFlight = new Map<string, string>();
  private readonly requested = new Map<string, string>();
  private readonly queue: Array<{ url: string; importer: string }> = [];
  private readonly seen = new Set<string>();
  private readonly stale = new Set<string>();
  private readonly verified = new Set<string>();
  private readonly aliases = new Map<string, Answer>();
  private readonly unconfirmed = new Set<string>();
  private readonly forced = new Set<string>();
  private nextId = 0;
  private readonly post: (payload: HotPayload) => void;
  private readonly deliver: (payload: HotPayload) => void;
  private readonly isKnown: (url: string) => boolean;
  private readonly limit: number;

  constructor(
    post: (payload: HotPayload) => void,
    deliver: (payload: HotPayload) => void,
    isKnown: (url: string) => boolean,
    limit = 32,
  ) {
    this.post = post;
    this.deliver = deliver;
    this.isKnown = isKnown;
    this.limit = limit;
  }

  private verify(url: string, answer: Answer): void {
    this.verified.add(url);
    this.unconfirmed.delete(url);
    const result = answer?.result;
    if (typeof result?.url === "string" && result.url !== url)
      this.aliases.set(url, { result: { ...result, invalidate: false } });
  }

  private answer(id: string, url: string, answer: Answer): void {
    this.verify(url, answer);
    queueMicrotask(() =>
      this.deliver({
        type: "custom",
        event: "vite:invoke",
        data: { name: "fetchModule", id: `response:${id}`, data: answer },
      }),
    );
    this.scan(url, answer);
  }

  private scan(importer: string, answer: Answer): void {
    const result = answer?.result;
    if (typeof result?.code !== "string") return;
    const imports = result.imports ?? importsOf(result.code);
    this.warm(imports.map((url) => [url, importer]));
  }

  private warm(modules: Array<[string, string]>): void {
    for (const [url, importer] of modules) {
      if (this.seen.has(url) || this.isKnown(url)) continue;
      this.seen.add(url);
      this.queue.push({ url, importer });
    }
    this.pump();
  }

  private pump(): void {
    while (this.inFlight.size < this.limit && this.queue.length > 0) {
      const { url, importer } = this.queue.shift() ?? { url: "", importer: "" };
      const id = `${PREFIX}${this.nextId++}`;
      this.inFlight.set(id, url);
      this.post({
        type: "custom",
        event: "vite:invoke",
        data: {
          name: "fetchModule",
          id: `send:${id}`,
          data: [url, importer, { cached: false }],
        },
      });
    }
  }

  private reset(): void {
    for (const id of this.inFlight.keys()) this.stale.add(id);
    for (const url of [...this.answers.keys(), ...this.inFlight.values()])
      this.unconfirmed.add(url);
    this.answers.clear();
    this.queue.length = 0;
    this.seen.clear();
    this.verified.clear();
    this.aliases.clear();
  }

  send(payload: HotPayload): void {
    const invoke = invokeOf(payload);
    const args = invoke?.data as [string, string, { cached?: boolean }] | null;
    if (invoke?.name !== "fetchModule" || !Array.isArray(args)) {
      this.post(payload);
      return;
    }
    const [url, importer, options] = args;
    const id = invoke.id.slice("send:".length);
    this.seen.add(url);
    if (options.cached === true && this.unconfirmed.has(url)) {
      this.forced.add(id);
      this.requested.set(id, url);
      this.post({
        ...payload,
        data: {
          ...invoke,
          data: [url, importer, { ...options, cached: false }],
        },
      } as HotPayload);
      return;
    }
    const local =
      options.cached === true
        ? { result: { cache: true as const } }
        : this.aliases.get(url);
    if (local != null && this.verified.has(url)) {
      this.answer(id, url, local);
      return;
    }
    if (options.cached !== true && this.answers.has(url)) {
      this.answer(id, url, this.answers.get(url));
      this.answers.delete(url);
      return;
    }
    const current =
      options.cached === true
        ? undefined
        : [...this.inFlight].find(
            ([key, value]) => value === url && !this.stale.has(key),
          )?.[0];
    if (current != null) {
      this.waiting.set(current, [...(this.waiting.get(current) ?? []), id]);
      return;
    }
    const queued = this.queue.findIndex((entry) => entry.url === url);
    if (queued !== -1) this.queue.splice(queued, 1);
    this.requested.set(id, url);
    this.post(payload);
  }

  receive(payload: HotPayload): boolean {
    if (payload.type === "full-reload" || payload.type === "update") {
      this.reset();
      return false;
    }
    if (payload.type === "custom" && payload.event === WARM) {
      this.warm(payload.data as Array<[string, string]>);
      return true;
    }
    const invoke = invokeOf(payload);
    if (!invoke?.id.startsWith("response:")) return false;
    const id = invoke.id.slice("response:".length);
    const answer = invoke.data as Answer;
    const requested = this.requested.get(id);
    if (requested != null) {
      this.requested.delete(id);
      if (this.forced.delete(id) && answer?.result != null)
        answer.result.invalidate = true;
      this.verify(requested, answer);
      this.scan(requested, answer);
      return false;
    }
    const url = this.inFlight.get(id);
    if (url == null) return id.startsWith(PREFIX);
    this.inFlight.delete(id);
    const waiting = this.waiting.get(id) ?? [];
    this.waiting.delete(id);
    const isStale = this.stale.delete(id);
    for (const runnerId of waiting) this.answer(runnerId, url, answer);
    if (!isStale && waiting.length === 0) this.answers.set(url, answer);
    if (!isStale) this.scan(url, answer);
    this.pump();
    return true;
  }
}
