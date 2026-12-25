import type { HostStorage } from "./host.ts";
import type { Recorded, Routes } from "./routes.ts";
import { nativeHost } from "./connection.ts";
import { ROUTES } from "./routes.ts";
import { redirectTargetOf } from "./web/fetch.ts";
import { appOrigin, isAppAnswer } from "./web/load.ts";
import { essenceOf } from "./web/page.ts";

type Entry = Recorded & { version: string; time: number };

const LIMIT = 50;

function bundledRoutes(): Routes {
  const routes = Reflect.get(globalThis, ROUTES) as Routes | undefined;
  return routes ?? { id: "", responses: {} };
}

function load(store: HostStorage | null, version: string): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  if (store == null) return entries;
  let stored: Record<string, unknown> = {};
  try {
    stored = JSON.parse(store.load() || "{}") as Record<string, unknown>;
  } catch {}
  for (const [key, value] of Object.entries(stored)) {
    if (key.startsWith("nativium:")) continue;
    try {
      const entry = JSON.parse(String(value)) as Entry;
      if (entry.version === version && Array.isArray(entry.headers)) {
        entries.set(key, entry);
        continue;
      }
    } catch {}
    store.set(key, null);
  }
  return entries;
}

function control({ headers }: Recorded): string {
  return (
    headers.find(([name]) => name.toLowerCase() === "cache-control")?.[1] ?? ""
  );
}

function seconds(value: string, directive: string): number {
  const match = new RegExp(
    String.raw`(?:^|,)\s*${directive}\s*=\s*"?(\d+)`,
    "i",
  ).exec(value);
  return match == null ? 0 : Number(match[1]);
}

function isServableStale(entry: Entry): boolean {
  const value = control(entry);
  const window =
    seconds(value, "max-age") + seconds(value, "stale-while-revalidate");
  return (
    /stale-while-revalidate/i.test(value) &&
    Date.now() - entry.time <= window * 1000
  );
}

function isStorable(response: Response): boolean {
  return (
    response.status === 200 &&
    !/no-store/i.test(response.headers.get("cache-control") ?? "")
  );
}

function replay({ status, headers, body }: Recorded): Response {
  return new Response(body, { status, headers });
}

export function serverData({
  match = () => false,
  types = [],
  version,
  refresh,
}: {
  match?: (url: URL) => boolean;
  types?: Array<string>;
  version?: string;
  refresh: () => Promise<void> | void;
}): void {
  const { id, responses } = bundledRoutes();
  const store = nativeHost()?.cache ?? null;
  const network = fetch;
  const current = version ?? id;
  const entries = load(store, current);
  const fresh = new Map<string, Response>();
  const served = new Set<string>();
  const launch = location.href;

  const keyOf = (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): string | null => {
    const request = input instanceof Request ? input : null;
    const method = init?.method ?? request?.method ?? "GET";
    if (method.toUpperCase() !== "GET") return null;
    const url = new URL(request?.url ?? String(input), location.href);
    if (url.origin !== location.origin) return null;
    const key = url.pathname + url.search;
    return responses[key] != null || match(url) ? key : null;
  };

  const isExpected = (key: string, response: Response): boolean => {
    const type = responses[key]?.headers.find(
      ([name]) => name.toLowerCase() === "content-type",
    )?.[1];
    return isAppAnswer(
      response,
      type == null ? types : [...types, essenceOf(type)],
    );
  };

  const forget = (key: string): void => {
    entries.delete(key);
    store?.set(key, null);
  };

  const save = (key: string, response: Response, body: string): void => {
    if (store == null) return;
    if (!isStorable(response)) {
      if (response.status === 200 && entries.has(key)) forget(key);
      return;
    }
    const headers: Array<[string, string]> = [...response.headers];
    const entry = { version: current, status: 200, headers, body };
    const stored = { ...entry, time: Date.now() };
    entries.set(key, stored);
    store.set(key, JSON.stringify(stored));
    if (entries.size <= LIMIT) return;
    let oldest: [string, Entry] | null = null;
    for (const item of entries)
      if (oldest == null || item[1].time < oldest[1].time) oldest = item;
    if (oldest != null) forget(oldest[0]);
  };

  const revalidate = (
    key: string,
    shown: Recorded,
    request: Promise<Response>,
  ): void => {
    void (async () => {
      const response = await request;
      const target = redirectTargetOf(response);
      const isMoved =
        target != null &&
        URL.parse(target.location, launch)?.origin === appOrigin();
      if (!isMoved && !isExpected(key, response)) return;
      const body = isMoved ? null : await response.text();
      if (body != null) save(key, response, body);
      if (body === shown.body || location.href !== launch) return;
      fresh.set(
        key,
        body == null
          ? response
          : new Response(body, {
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

  const launched = (key: string): Recorded | null => {
    if (location.href !== launch || served.has(key)) return null;
    const entry = entries.get(key);
    const bundled = responses[key];
    if (entry != null && (bundled != null || isServableStale(entry)))
      return entry;
    return bundled ?? null;
  };

  const cached: typeof fetch = async (input, init) => {
    const key = keyOf(input, init);
    if (key == null) return network(input, init);
    const answer = fresh.get(key);
    if (answer != null) {
      fresh.delete(key);
      return answer;
    }
    const shown = launched(key);
    if (shown != null) {
      served.add(key);
      revalidate(key, shown, network(input, init));
      return replay(shown);
    }
    try {
      const response = await network(input, init);
      if (!isExpected(key, response)) return response;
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
      const fallback = entries.get(key) ?? responses[key];
      if (
        fallback == null ||
        (error instanceof Error && error.name === "AbortError")
      )
        throw error;
      return replay(fallback);
    }
  };

  Object.assign(globalThis, { fetch: cached });
}
