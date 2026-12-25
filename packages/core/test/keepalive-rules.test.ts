import { Buffer } from "node:buffer";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { binding } from "#binding";
import { createFetch } from "#web/fetch";

const { keepaliveNext } = binding as {
  keepaliveNext: (
    state: string,
    status: number,
    headers: string,
  ) => string | null;
};

type Pairs = Array<[string, string]>;
type Sent = {
  id: number;
  method: string;
  url: string;
  headers: Pairs;
  body: string | null;
  hasCredentials: boolean;
  state: string;
};
type Answer = { status: number; headers: Pairs };

const PAGE = "https://app.test/shop/page?q=1";
const APP = "https://app.test";
const CASES = 20_000;
const HOPS = 5;

function randomFrom(seed: number): <T>(items: ReadonlyArray<T>) => T {
  let state = seed;
  return (items) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return items[Math.floor((state / 2_147_483_648) * items.length)]!;
  };
}

type Pick = ReturnType<typeof randomFrom>;

const URLS = [
  `${APP}/first`,
  `${APP}/first#part`,
  "http://app.test/plain",
  "https://other.test/first",
  "http://other.test/plain",
  "http://localhost:8080/first",
];
const LOCATIONS = [
  ...URLS,
  "/next",
  "next?x=1",
  "//third.test/next",
  "?again",
  "https://user:secret@other.test/next",
  `https://user:secret@app.test/next`,
  "ftp://other.test/next",
  "data:text/plain,hi",
  "https://[bad",
  "",
];
const POLICIES = [
  "",
  "no-referrer",
  "no-referrer-when-downgrade",
  "same-origin",
  "origin",
  "strict-origin",
  "origin-when-cross-origin",
  "strict-origin-when-cross-origin",
  "unsafe-url",
] as const;
const HEADERS: Array<Record<string, string>> = [
  {},
  {},
  { "content-type": "application/json" },
  { "content-type": "Text/Plain; charset=utf-8" },
  { "content-type": 'text/plain; x="y"' },
  { "x-a": "1", "x-b": "2" },
  { authorization: "secret" },
  { "accept-language": "en-US,en;q=0.5" },
  { "accept-language": "en_US" },
  { "accept-language": "a".repeat(129) },
  { accept: "text/html", range: "bytes=0-10" },
  { range: "bytes=-10" },
];

function requestOf(pick: Pick): [string, RequestInit] {
  const mode = pick([
    "cors",
    "cors",
    "cors",
    "no-cors",
    "same-origin",
  ] as const);
  const method = pick(
    mode === "no-cors"
      ? ["GET", "POST", "HEAD"]
      : ["GET", "POST", "POST", "HEAD", "PUT", "DELETE"],
  );
  const hasBody = method !== "GET" && method !== "HEAD";
  return [
    pick(URLS),
    {
      mode,
      method,
      keepalive: true,
      credentials: pick(["same-origin", "include", "omit"] as const),
      redirect:
        mode === "no-cors"
          ? "follow"
          : pick(["follow", "follow", "follow", "error", "manual"] as const),
      referrer: pick(["about:client", "about:client", "", `${APP}/other`]),
      referrerPolicy: pick(POLICIES),
      headers: pick(HEADERS),
      ...(hasBody && { body: pick(["hi", "é\0ÿ", ""]) }),
    },
  ];
}

function answerTo(pick: Pick, sent: Sent): Answer {
  const asked = (name: string): string =>
    sent.headers.find(([key]) => key === name)?.[1] ?? "";
  const headers: Pairs = [["access-control-max-age", "0"]];
  const allowed = pick([
    asked("origin") || APP,
    asked("origin") || APP,
    asked("origin") || APP,
    "*",
    "null",
    "https://no.test",
    `${APP}, ${APP}`,
    null,
  ]);
  if (allowed != null) headers.push(["access-control-allow-origin", allowed]);
  const credentials = pick(["true", "true", "false", null]);
  if (credentials != null)
    headers.push(["access-control-allow-credentials", credentials]);
  const policy = pick([null, null, null, "origin, bogus", ...POLICIES]);
  if (policy != null) headers.push(["referrer-policy", policy]);
  if (sent.method === "OPTIONS") {
    const names = pick([
      asked("access-control-request-headers"),
      asked("access-control-request-headers").toUpperCase(),
      "*",
      "x-a",
      null,
    ]);
    if (names != null) headers.push(["access-control-allow-headers", names]);
    const methods = pick(["PUT, DELETE", "PUT, DELETE", "*", "put", null]);
    if (methods != null)
      headers.push(["access-control-allow-methods", methods]);
    return { status: pick([200, 204, 204, 204, 302, 404]), headers };
  }
  const location = pick([...LOCATIONS, null]);
  if (location != null) headers.push(["location", location]);
  return { status: pick([200, 301, 302, 303, 307, 307, 308, 404]), headers };
}

const native: Parameters<typeof createFetch>[0] = {
  baseURL: PAGE,
  cancelRequest: () => {},
};
const queue: Array<Sent> = [];
native.request = (
  id,
  method,
  url,
  headers,
  body,
  hasCredentials,
  keepalive,
) => {
  queue.push({
    id,
    method,
    url,
    headers,
    body: body == null ? null : Buffer.from(body).toString("base64"),
    hasCredentials,
    state: String(keepalive),
  });
};

const settled = async (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));

function comparable(sent: Omit<Sent, "id">): unknown {
  const state = JSON.parse(sent.state) as Record<string, unknown>;
  const sorted = (pairs: Pairs): Pairs =>
    pairs.toSorted(([a], [b]) => (a < b ? -1 : Number(a > b)));
  return {
    method: sent.method,
    url: new URL(sent.url).href,
    headers: sorted(sent.headers),
    body: sent.body,
    hasCredentials: sent.hasCredentials,
    state: { ...state, headers: sorted(state.headers as Pairs) },
  };
}

const seen = { redirects: 0, asked: 0, allowed: 0, ends: 0 };

async function walk(seed: number): Promise<void> {
  const pick = randomFrom(seed * 7919 + 1);
  const fetch = createFetch(native);
  const [url, init] = requestOf(pick);
  queue.length = 0;
  const answered = (async () => {
    try {
      await fetch(url, init as Parameters<typeof fetch>[1]);
    } catch {}
  })();
  await settled();
  const trail: Array<unknown> = [[url, init]];
  for (let hop = 0; hop < HOPS; hop++) {
    const sent = queue.shift();
    if (sent == null) break;
    const answer = answerTo(pick, sent);
    trail.push([sent.method, sent.url, answer]);
    const rust = keepaliveNext(
      sent.state,
      answer.status,
      JSON.stringify(answer.headers),
    );
    native.responded?.(sent.id, answer.status, "", sent.url, answer.headers);
    await settled();
    native.completed?.(sent.id, null);
    const page = queue[0];
    if (page == null) seen.ends++;
    else if (sent.method === "OPTIONS") seen.allowed++;
    else if (page.method === "OPTIONS") seen.asked++;
    else seen.redirects++;
    expect(
      rust == null ? null : comparable(JSON.parse(rust) as Omit<Sent, "id">),
      `case ${seed}: ${JSON.stringify(trail)}`,
    ).toEqual(page == null ? null : comparable(page));
    if (page == null) break;
  }
  for (const { id } of queue) native.completed?.(id, "over");
  await answered;
}

beforeAll(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterAll(() => {
  vi.restoreAllMocks();
});

it("continues a keepalive request after its page is gone by the same rules as fetch()", async () => {
  for (let seed = 0; seed < CASES; seed++) await walk(seed);
  for (const count of Object.values(seen)) expect(count).toBeGreaterThan(300);
}, 60_000);
