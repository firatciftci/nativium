import type { HostStorage } from "@nativium/core/internal/navigation";
import {
  nativeHost,
  setPrefetchTarget,
  takePrefetch,
} from "@nativium/core/internal/navigation";

type Entry = {
  version: string;
  type: string;
  control: string;
  body: string;
  time: number;
};

const LIMIT = 50;

function load(store: HostStorage, version: string): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  let stored: Record<string, unknown> = {};
  try {
    stored = JSON.parse(store.load() || "{}") as Record<string, unknown>;
  } catch {}
  for (const [key, value] of Object.entries(stored)) {
    try {
      const entry = JSON.parse(String(value)) as Entry;
      if (entry.version === version) {
        entries.set(key, entry);
        continue;
      }
    } catch {}
    store.set(key, null);
  }
  return entries;
}

function seconds(control: string, directive: string): number {
  const match = new RegExp(
    String.raw`(?:^|,)\s*${directive}\s*=\s*"?(\d+)`,
    "i",
  ).exec(control);
  return match == null ? 0 : Number(match[1]);
}

function isServableStale({ control, time }: Entry): boolean {
  const window =
    seconds(control, "max-age") + seconds(control, "stale-while-revalidate");
  return (
    /stale-while-revalidate/i.test(control) &&
    Date.now() - time <= window * 1000
  );
}

function isStorable(response: Response): boolean {
  return (
    response.status === 200 &&
    !/no-store/i.test(response.headers.get("cache-control") ?? "")
  );
}

function replay({ type, body }: Entry): Response {
  return new Response(body, { status: 200, headers: { "content-type": type } });
}

function dataKey(input: RequestInfo | URL, init?: RequestInit): string | null {
  if (typeof input !== "string" && !(input instanceof URL)) return null;
  if ((init?.method ?? "GET").toUpperCase() !== "GET") return null;
  const url = new URL(input, location.href);
  return url.origin === location.origin && url.pathname.endsWith("__data.json")
    ? url.href
    : null;
}

function dataURL(page: URL): URL {
  const url = new URL(page);
  url.hash = "";
  url.pathname = url.pathname.endsWith(".html")
    ? url.pathname.replace(/\.html$/, ".html__data.json")
    : `${url.pathname.replace(/\/$/, "")}/__data.json`;
  if (page.pathname.endsWith("/"))
    url.searchParams.append("x-sveltekit-trailing-slash", "1");
  return url;
}

export function servePrefetches(): void {
  const network = fetch;
  setPrefetchTarget({ url: dataURL, fetch: network });
  const served: typeof fetch = async (input, init) => {
    const key = dataKey(input, init);
    if (key == null) return network(input, init);
    const url = new URL(key);
    url.searchParams.delete("x-sveltekit-invalidated");
    return takePrefetch(url.href) ?? network(input, init);
  };
  Object.assign(globalThis, { fetch: served });
}

export function cacheData(
  version: string,
  refresh: () => Promise<void>,
): () => void {
  const store = nativeHost()?.cache;
  if (store == null) return () => {};
  const network = fetch;
  const entries = load(store, version);
  const fresh = new Map<string, Response>();
  const launch: { isStarting: boolean; started: () => void } = {
    isStarting: true,
    started: () => {},
  };
  const started = new Promise<void>((resolve) => {
    launch.started = resolve;
  });

  const forget = (key: string): void => {
    entries.delete(key);
    store.set(key, null);
  };

  const save = (key: string, response: Response, body: string): void => {
    if (!isStorable(response)) {
      if (response.status === 200 && entries.has(key)) forget(key);
      return;
    }
    const control = response.headers.get("cache-control") ?? "";
    const type = response.headers.get("content-type") ?? "application/json";
    const entry = { version, type, control, body, time: Date.now() };
    entries.set(key, entry);
    store.set(key, JSON.stringify(entry));
    if (entries.size <= LIMIT) return;
    let oldest: [string, Entry] | null = null;
    for (const item of entries)
      if (oldest == null || item[1].time < oldest[1].time) oldest = item;
    if (oldest != null) forget(oldest[0]);
  };

  const revalidate = (
    key: string,
    entry: Entry,
    request: Promise<Response>,
  ): void => {
    const page = location.href;
    void (async () => {
      const response = await request;
      const body = await response.text();
      save(key, response, body);
      if (response.status === 200 && body === entry.body) return;
      await started;
      if (location.href !== page) return;
      fresh.set(
        key,
        new Response(body, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        }),
      );
      try {
        await refresh();
      } finally {
        fresh.delete(key);
      }
    })().catch(() => {});
  };

  const cached: typeof fetch = async (input, init) => {
    const key = dataKey(input, init);
    if (key == null) return network(input, init);
    const answer = fresh.get(key);
    if (answer != null) {
      fresh.delete(key);
      return answer;
    }
    const entry = entries.get(key);
    if (entry != null && launch.isStarting && isServableStale(entry)) {
      revalidate(key, entry, network(input, init));
      return replay(entry);
    }
    try {
      const response = await network(input, init);
      if (!isStorable(response)) {
        save(key, response, "");
        return response;
      }
      const copy = response.clone();
      void copy
        .text()
        .then((body) => {
          save(key, copy, body);
        })
        .catch(() => {});
      return response;
    } catch (error) {
      if (
        entry == null ||
        (error instanceof Error && error.name === "AbortError")
      )
        throw error;
      return replay(entry);
    }
  };

  Object.assign(globalThis, { fetch: cached });

  return () => {
    launch.isStarting = false;
    launch.started();
  };
}
