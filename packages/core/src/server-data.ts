import type { HostStorage } from "./host.ts";
import type { Recorded } from "./routes.ts";
import type { Page } from "./web/load.ts";
import { nativeHost } from "./connection.ts";
import { isDevelopment } from "./dev/state.ts";
import {
  answerPolicies,
  checkPolicies,
  isOnlyInPage,
  keepPolicies,
  recordPolicies,
  renewed,
} from "./dom/server-policies.ts";
import { bundledRoutes, PAGE_DATA, PAGE_POLICIES } from "./routes.ts";
import { exempt } from "./web/csp.ts";
import { dropStoredRecords, storedRecords } from "./web/engine-records.ts";
import { manualRedirect, redirectTargetOf, setResponse } from "./web/fetch.ts";
import { appOrigin, engine, isAppAnswer } from "./web/load.ts";
import { essenceOf } from "./web/page.ts";

type Entry = Recorded & { version: string; time: number };
type Verdict = "keep" | "drop" | "ignore";
type Sent = {
  response: Response;
  verdict: Verdict;
  isKept: boolean;
  isLatest: () => boolean;
  keep: (body: string) => void;
};

const LIMIT = 50;
const CHECK_DELAY = 1000;
const DENIED = new Set([401, 403]);
const GONE = new Set([404, 410]);
const REPLAYED =
  /^(?:cache-control|content-(?:type|security-policy(?:-report-only)?)|x-(?:content-type|frame)-options)$/iu;

function parsed(): Map<string, Entry | null> {
  const entries = new Map<string, Entry | null>();
  const stored = storedRecords();
  dropStoredRecords();
  for (const [key, value] of Object.entries(stored)) {
    if (key.startsWith("nativium:")) continue;
    entries.set(key, null);
    try {
      const entry = JSON.parse(value) as Entry;
      if (Array.isArray(entry.headers)) entries.set(key, entry);
    } catch {}
  }
  return entries;
}

function storedAnswers(
  store: HostStorage | null,
  version: string,
): {
  entries: () => Map<string, Entry>;
  write: (key: string, entry: Entry | null) => void;
  writesElsewhere: () => number;
  own: (run: () => void) => void;
} {
  let known = new Map<string, Entry>();
  let seen: number | null = null;
  let writes = 0;
  const count = (): number => store?.version?.() ?? writes;
  const write = (key: string, entry: Entry | null): void => {
    if (store == null) return;
    const before = count();
    writes += 1;
    store.set(key, entry == null ? null : JSON.stringify(entry));
    if (seen !== before) return;
    seen += 1;
    if (entry == null) known.delete(key);
    else known.set(key, entry);
  };
  const entries = (): Map<string, Entry> => {
    if (store == null || seen === count()) return known;
    seen = count();
    known = new Map();
    for (const [key, entry] of parsed())
      if (entry?.version === version) known.set(key, entry);
      else write(key, null);
    return known;
  };
  const own = (run: () => void): void => {
    const before = count();
    run();
    const made = count() - before;
    writes += made;
    if (seen === before) seen += made;
  };
  return { entries, write, writesElsewhere: () => count() - writes, own };
}

function headerOf({ headers }: Recorded, wanted: string): string {
  return headers.find(([name]) => name.toLowerCase() === wanted)?.[1] ?? "";
}

function typeOf(recorded: Recorded): string {
  return essenceOf(headerOf(recorded, "content-type"));
}

function seconds(value: string, directive: string): number {
  const match = new RegExp(
    String.raw`(?:^|,)\s*${directive}\s*=\s*"?(\d+)`,
    "i",
  ).exec(value);
  return match == null ? 0 : Number(match[1]);
}

function isServableStale(entry: Entry): boolean {
  const value = headerOf(entry, "cache-control");
  const window =
    seconds(value, "max-age") + seconds(value, "stale-while-revalidate");
  return (
    /stale-while-revalidate/i.test(value) &&
    Date.now() - entry.time <= window * 1000
  );
}

function isStorable(
  { status, headers }: Response,
  isForEveryone: boolean,
): boolean {
  const value = headers.get("cache-control") ?? "";
  if (status !== 200 || /\bno-store\b/i.test(value)) return false;
  return (
    isForEveryone ||
    (/\bprivate\b/i.test(value) &&
      /\bstale-while-revalidate\b/i.test(value) &&
      !/\b(?:public|s-maxage)\b/i.test(value))
  );
}

function replay(recorded: Recorded, key: string): Response {
  const { status, headers, body } = renewed(recorded);
  return setResponse(new Response(body, { status, headers }), {
    url: new URL(key, location.origin).href,
  });
}

async function withoutServer(
  recorded: Recorded,
  key: string,
  ask: typeof fetch,
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const { status, headers } = recorded;
  const target = status < 300 ? null : headers[0]?.[1];
  if (target == null) return replay(recorded, key);
  const request = input instanceof Request ? input : null;
  if ((init?.redirect ?? request?.redirect) === "manual")
    return manualRedirect(
      setResponse(new Response(null), { status: 0, type: "opaqueredirect" }),
      status,
      target,
    );
  const url = new URL(target, location.origin);
  const response = await ask(
    request == null ? url : new Request(url, request),
    init,
  );
  return response.redirected
    ? response
    : setResponse(response, { url: url.href, redirected: true });
}

function kindOf(pattern: string | null): Page | null {
  if (pattern == null) return null;
  return /[$*:[]/u.test(pattern) ? "parametric" : "fixed";
}

async function laterKindOf(
  pattern: Promise<string | null>,
): Promise<Page | null> {
  return kindOf(await pattern);
}

export function serverData({
  match,
  isForEveryone = () => false,
  types = [],
  headers: replayed,
  page,
  pages,
  pageData,
  version,
  refresh,
}: {
  match: (url: URL, headers: Headers) => boolean;
  isForEveryone?: (url: URL) => boolean;
  types?: Array<string>;
  headers?: RegExp;
  page?: (url: URL) => string | null | Promise<string | null>;
  pages?: () => Iterable<string> | Promise<Iterable<string>>;
  pageData?: (page: URL) => string;
  version?: string;
  refresh: (url: URL) => Promise<void> | void;
}): void {
  const bundle = bundledRoutes();
  const { id, responses } = bundle ?? { id: "", responses: {} };
  const asked = (Reflect.get(globalThis, PAGE_DATA) ?? []) as Array<string>;
  if (bundle == null) Reflect.set(globalThis, PAGE_DATA, asked);
  const store = nativeHost()?.cache ?? null;
  const network = fetch;
  const current = version ?? id;
  const { entries, write, writesElsewhere, own } = storedAnswers(
    store,
    current,
  );
  const atStart = new Map(entries());
  const served = new Set<string>();
  const sent = new Map<string, number>();
  const answered = new Map<string, number>();
  const launch = location.href;
  const launchPage = new URL(launch);
  const launchData = pageData?.(launchPage) ?? null;
  const latest: { answer: Promise<Response> | null } = { answer: null };
  const answeredData = new Map<string, Headers>();
  let changes = 0;

  const isLaunchData = (key: string): boolean =>
    launchData != null && new URL(key, location.origin).pathname === launchData;

  const handOut = (key: string, response: Response): Response => {
    if (isLaunchData(key))
      answerPolicies(launchPage.pathname, response.headers);
    return response;
  };

  const isShared = (key: string): boolean =>
    isForEveryone(new URL(key, location.origin));

  engine.changed = () => {
    changes += 1;
  };

  engine.pageAt = async (url) => {
    const recorded = responses[url.pathname + url.search];
    if (recorded != null && typeOf(recorded) === "text/html") return "fixed";
    const pattern = page?.(url) ?? null;
    return pattern instanceof Promise ? laterKindOf(pattern) : kindOf(pattern);
  };

  const canChangeServer = (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): boolean => {
    const request = input instanceof Request ? input : null;
    const method = init?.method ?? request?.method ?? "GET";
    const url = URL.parse(request?.url ?? String(input), location.href);
    return method.toUpperCase() !== "GET" && url?.origin === location.origin;
  };

  const keyOf = (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): string | null => {
    const request = input instanceof Request ? input : null;
    const method = init?.method ?? request?.method ?? "GET";
    if (method.toUpperCase() !== "GET") return null;
    const url = new URL(request?.url ?? String(input), location.href);
    if (url.origin !== location.origin) return null;
    const headers = new Headers(init?.headers ?? request?.headers);
    if (headers.has("authorization") || !match(url, headers)) return null;
    const key = url.pathname + url.search;
    if (bundle == null) asked.push(key);
    return key;
  };

  const verdictOf = (key: string, response: Response): Verdict => {
    const { ok: isOk, status, type, headers } = response;
    const target = redirectTargetOf(response);
    if (target != null)
      return URL.parse(target.location, launch)?.origin === appOrigin()
        ? "drop"
        : "ignore";
    const recorded = responses[key];
    const allowed = recorded == null ? types : [...types, typeOf(recorded)];
    const isDenied = DENIED.has(status);
    const isGone = isDenied || GONE.has(status);
    if (
      !isAppAnswer(
        { ok: isOk || isGone, type, headers },
        isDenied ? [] : allowed,
      )
    )
      return "ignore";
    return isGone ? "drop" : "keep";
  };

  const save = (key: string, response: Response, body: string): void => {
    const headers = [...response.headers].filter(
      ([name]) => REPLAYED.test(name) || replayed?.test(name) === true,
    );
    const entry = { version: current, status: 200, headers, body };
    write(key, { ...entry, time: Date.now() });
    const all = entries();
    if (all.size <= LIMIT) return;
    let oldest: [string, Entry] | null = null;
    for (const item of all)
      if (oldest == null || item[1].time < oldest[1].time) oldest = item;
    if (oldest != null) write(oldest[0], null);
  };

  const send = async (
    key: string,
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Sent> => {
    const turn = (sent.get(key) ?? 0) + 1;
    const isForLaunch = turn === 1 && location.href === launch;
    sent.set(key, turn);
    const before = writesElsewhere();
    const changesBefore = changes;
    const answer = isForLaunch
      ? exempt(async () => network(input, init))
      : network(input, init);
    if (isLaunchData(key)) latest.answer = answer;
    const response = await answer;
    const verdict = verdictOf(key, response);
    if (verdict === "keep" && bundle == null) {
      const { pathname } = new URL(
        response.url === "" ? key : response.url,
        launch,
      );
      answeredData.set(pathname, response.headers);
    }
    if (verdict === "keep" && isLaunchData(key))
      own(() => {
        keepPolicies(launchPage.pathname, response.headers);
      });
    const isKept = verdict === "keep" && isStorable(response, isShared(key));
    if (turn > (answered.get(key) ?? 0)) {
      answered.set(key, turn);
      if (verdict !== "ignore" && !isKept) write(key, null);
    }
    return {
      response,
      verdict,
      isKept,
      isLatest: () => sent.get(key) === turn,
      keep(body) {
        if (
          isKept &&
          changesBefore === changes &&
          answered.get(key) === turn &&
          before === writesElsewhere()
        )
          save(key, response, body);
      },
    };
  };

  const revalidate = async (
    key: string,
    shown: Recorded,
    input: RequestInfo | URL,
    init: RequestInit,
  ): Promise<void> => {
    const answer = await send(key, input, init);
    if (answer.verdict === "ignore") return;
    const body =
      answer.verdict === "keep" ? await answer.response.text() : null;
    if (body != null && (isShared(key) || body === shown.body))
      answer.keep(body);
    else if (!isShared(key))
      try {
        await refresh(new URL(key, location.origin));
      } finally {
        if (answer.isKept && answer.isLatest()) {
          const { response, isKept, keep } = await send(key, input, init);
          if (isKept) keep(await response.text());
        }
      }
  };

  const launched = (key: string): Recorded | null => {
    if (location.href !== launch || served.has(key)) return null;
    const entry = atStart.get(key);
    if (
      entry != null &&
      entry.time === entries().get(key)?.time &&
      (isShared(key) || isServableStale(entry))
    )
      return entry;
    const recorded = responses[key];
    return recorded?.status === 200 ? recorded : null;
  };

  const launchHeaders = async (): Promise<Headers | null> => {
    try {
      const answer = await latest.answer;
      return answer?.headers ?? null;
    } catch {
      return null;
    }
  };

  const dataOf = (page: string): Headers | null => {
    for (const name of [page, `${page.replace(/\/$/u, "")}/`]) {
      const data = pageData?.(new URL(name, launch)) ?? "";
      const headers = answeredData.get(data);
      if (headers != null) return headers;
    }
    return null;
  };

  const checkLaunch = async (): Promise<void> => {
    const kind = await engine.pageAt(launchPage);
    if (kind == null) return;
    await checkPolicies({
      url: launchPage,
      hasParameters: kind === "parametric",
      hasData: pageData != null,
      headers: (await launchHeaders()) ?? new Headers(),
    });
  };

  const checkWhenShown = (): void => {
    setTimeout(() => {
      if (document.querySelector("body > *") == null) checkWhenShown();
      else void checkLaunch().catch(() => {});
    }, CHECK_DELAY);
  };

  const cached: typeof fetch = async (input, init) => {
    if (canChangeServer(input, init)) {
      engine.changed();
      try {
        return await network(input, init);
      } finally {
        engine.changed();
      }
    }
    const key = keyOf(input, init);
    if (key == null) return network(input, init);
    const shown = launched(key);
    if (shown != null) {
      served.add(key);
      void revalidate(key, shown, input, { ...init, signal: null }).catch(
        () => {},
      );
      return handOut(key, replay(shown, key));
    }
    try {
      const { response, verdict, isKept, keep } = await send(key, input, init);
      if (verdict === "keep") handOut(key, response);
      if (!isKept) return response;
      void response
        .clone()
        .text()
        .then(keep)
        .catch(() => {});
      return response;
    } catch (error) {
      const fallback = entries().get(key) ?? responses[key];
      if (
        fallback == null ||
        (error instanceof Error && error.name === "AbortError")
      )
        throw error;
      const answer = await withoutServer(fallback, key, cached, input, init);
      return answer.type === "opaqueredirect" ? answer : handOut(key, answer);
    }
  };

  Object.assign(globalThis, { fetch: cached });
  if (bundle != null && isOnlyInPage(launchPage.pathname)) checkWhenShown();
  if (bundle != null || pages == null) return;
  Reflect.set(globalThis, PAGE_POLICIES, async () => {
    const fixed = [...(await pages())].filter(
      (pattern) => kindOf(pattern) === "fixed",
    );
    return JSON.stringify(
      await recordPolicies(fixed, {
        page: launchPage.pathname,
        hasData: pageData != null,
        dataOf,
      }),
    );
  });
  if (isDevelopment()) checkWhenShown();
}
