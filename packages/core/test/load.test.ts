import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Request } from "#web/fetch";
import type { Landing, LoadRequest, Page, Source } from "#web/load";
import { parentOf, sourceOf } from "#dom/csp";
import { document } from "#renderer";
import { AbortController } from "#web/events";
import { browserFetch, Response } from "#web/fetch";
import {
  admit,
  answers,
  ask,
  askAtLaunch,
  engine,
  load,
  loadAppPage,
  placeOf,
} from "#web/load";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const APP = "https://app.example";
const held: { app: ReturnType<typeof launch> | null } = { app: null };
const errors = vi.spyOn(console, "error");

beforeEach(() => {
  held.app = launch(Counter, {
    url: `${APP}/`,
    contentSecurityPolicy: "frame-src https: blob: about:",
  });
  errors.mockReturnValue();
});

afterEach(async () => {
  await held.app?.destroy();
  errors.mockReset();
});

function request(href: string, given: Partial<LoadRequest> = {}): LoadRequest {
  const app = sourceOf(document);
  return {
    kind: "frame",
    url: new URL(href),
    initiator: app,
    parent: parentOf(document),
    sandbox: null,
    markup: "",
    body: null,
    ...given,
  };
}

function webViewFrame(): Source {
  return {
    url: "https://other.example/",
    origin: "null",
    referrer: "",
    policies: null,
    self: "",
    sandbox: new Set(["allow-scripts"]),
  };
}

it("refuses a load that nobody is known to have asked for, before anything is requested", async () => {
  const fetched = vi.spyOn(globalThis, "fetch");
  for (const kind of ["frame", "popup"] as const)
    for (const href of [`${APP}/page`, "about:blank", "https://other.example/"])
      expect(
        await load(request(href, { kind, initiator: null })),
      ).toMatchObject({ kind: "refused" });
  expect(await load(request(`${APP}/page`, { parent: null }))).toMatchObject({
    kind: "refused",
  });
  expect(fetched).not.toHaveBeenCalled();
  expect(errors).toHaveBeenCalledTimes(7);
  fetched.mockRestore();
});

it("refuses a page that would inherit policies that aren't known, and gives other pages to a web view frame", () => {
  const initiator = webViewFrame();
  expect(admit(request("about:blank", { initiator }))).toMatchObject({
    kind: "refused",
  });
  expect(admit(request(`blob:${APP}/id`, { initiator }))).toMatchObject({
    kind: "refused",
  });
  expect(admit(request(`${APP}/page`, { initiator }))).toBeNull();
  expect(admit(request("about:srcdoc", { initiator }))).toMatchObject({
    kind: "engine",
  });
});

it("runs only the app's own pages in the engine", () => {
  const places = {
    [`${APP}/page`]: "engine",
    [`blob:${APP}/id`]: "engine",
    "about:blank": "engine",
    "about:srcdoc": "engine",
    "https://app.example:8443/": "isolated",
    "http://app.example/": "isolated",
    "blob:https://other.example/id": "isolated",
    "blob:null/id": "isolated",
    "data:text/html,x": "isolated",
    "javascript:0": "isolated",
    "about:config": "isolated",
    "mailto:a@b.c": "outside",
    "maps:q": "outside",
  };
  for (const [href, place] of Object.entries(places)) {
    expect([href, placeOf(new URL(href), null)]).toEqual([href, place]);
    expect([href, placeOf(new URL(href), new Set())]).toEqual([
      href,
      place === "engine" ? "isolated" : place,
    ]);
  }
});

it("answers without waiting for a page that needs no request", () => {
  const own = request("about:srcdoc", { markup: "<p>x</p>" });
  expect(admit(own)).toMatchObject({ kind: "engine", markup: "<p>x</p>" });
  expect(admit(request("https://other.example/"))).toMatchObject({
    kind: "isolated",
  });
  expect(admit(request("file:///x"))).toMatchObject({
    kind: "refused",
    isShown: false,
  });
  expect(admit(request("http://other.example/"))).toMatchObject({
    kind: "refused",
    isShown: true,
  });
});

const ANSWERS = {
  page: async () =>
    new Response("<h1>Hi</h1>", { headers: { "content-type": "text/html" } }),
  failure: async () => new Response("Broken", { status: 503 }),
  empty: async () => new Response(null, { status: 204 }),
  down: async (): Promise<Response> => {
    throw new TypeError("Failed to fetch");
  },
  never: async ({ signal }: Request) =>
    new Promise<Response>((_, reject) => {
      signal?.addEventListener("abort", () => {
        reject(signal.reason);
      });
    }),
};

async function landing(
  page: Page | null | typeof engine.pageAt,
  answer: keyof typeof ANSWERS,
  isLaunch = false,
): Promise<[landing: Landing | null, requests: number]> {
  const { pageAt } = engine;
  const { current } = browserFetch;
  const fetched = vi.fn(ANSWERS[answer]);
  engine.pageAt = typeof page === "function" ? page : () => page;
  browserFetch.current = fetched;
  const url = new URL(`${APP}/page`);
  try {
    const found = isLaunch
      ? await askAtLaunch(url)
      : await ask({
          url,
          initiator: sourceOf(document),
          body: null,
          signal: new AbortController().signal,
        });
    return [found, fetched.mock.calls.length];
  } finally {
    engine.pageAt = pageAt;
    browserFetch.current = current;
  }
}

it("starts at a page the build knows without asking, and asks first when the address has parameters or isn't known", async () => {
  const asked = { status: 200, body: "<h1>Hi</h1>" };
  expect(await landing("fixed", "page")).toMatchObject([
    { kind: "start", answer: null },
    0,
  ]);
  for (const page of ["parametric", null] as const)
    expect(await landing(page, "page")).toMatchObject([
      { kind: "start", answer: asked },
      1,
    ]);
});

function malformed(): never {
  throw new URIError("URI malformed");
}

it("asks the server when the framework fails to say which page an address is", async () => {
  for (const page of [malformed, async () => malformed()])
    expect(await landing(page, "page")).toMatchObject([
      { kind: "start", answer: { status: 200 } },
      1,
    ]);
});

it("shows an answer that the page before carried only at its own address", async () => {
  const shown = async (href: string): Promise<string | null> => {
    answers.carried = {
      url: `${APP}/page`,
      status: 200,
      headers: [],
      body: "carried",
      isShown: false,
      isCarried: true,
      policies: null,
    };
    const given: Array<globalThis.Response | null> = [];
    await loadAppPage(new URL(href), async (_, __, answer) => {
      given.push(answer);
      return new globalThis.Response("<p>x</p>", {
        headers: { "content-type": "text/html" },
      });
    });
    expect(given).toHaveLength(1);
    return (await given[0]?.text()) ?? null;
  };
  expect(await shown(`${APP}/page`)).toBe("carried");
  expect(await shown(`${APP}/other`)).toBeNull();
  expect(await shown(`${APP}/page?a=1`)).toBeNull();
});

it("starts at a page the build knows when the server is down or fails, and otherwise stays", async () => {
  for (const answer of ["down", "failure"] as const)
    expect(await landing("parametric", answer)).toMatchObject([
      { kind: "start", answer: null },
      1,
    ]);
  expect(errors).not.toHaveBeenCalled();
  expect(await landing(null, "down")).toEqual([
    { kind: "stay", isFailed: true },
    1,
  ]);
  expect(errors).toHaveBeenCalledOnce();
});

it("starts at a page the build knows when the server doesn't answer in time", async () => {
  vi.useFakeTimers();
  try {
    const waiting = landing("parametric", "never");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await waiting).toMatchObject([{ kind: "start", answer: null }, 1]);
  } finally {
    vi.useRealTimers();
  }
});

it("stays on the page when the answer has no content", async () => {
  expect(await landing(null, "empty")).toEqual([
    { kind: "stay", isFailed: false },
    1,
  ]);
});

it("asks the server about a link only when the build has no page for it or only a catch-all, and not without a connection", async () => {
  for (const page of ["fixed", "parametric"] as const)
    expect(await landing(page, "page", true)).toEqual([null, 0]);
  for (const page of ["catch-all", null] as const)
    expect(await landing(page, "page", true)).toMatchObject([
      { kind: "start", answer: { status: 200 } },
      1,
    ]);
  const isOnline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    expect(await landing("catch-all", "page", true)).toEqual([null, 0]);
    expect(await landing(null, "page", true)).toEqual([
      { kind: "stay", isFailed: true },
      0,
    ]);
  } finally {
    isOnline.mockRestore();
  }
});

it("asks the server about a link once and starts without it after 10 seconds", async () => {
  vi.useFakeTimers();
  try {
    const waiting = landing("catch-all", "never", true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await waiting).toEqual([{ kind: "stay", isFailed: true }, 1]);
  } finally {
    vi.useRealTimers();
  }
});

const MARK = "__web_build";
const HTML = { "content-type": "text/html" };

it.for<
  [
    title: string,
    isShown: boolean,
    given: {
      status?: number;
      body?: string;
      headers?: Record<string, string>;
      mark?: string | null;
      page?: Page | null;
      isServerPage?: boolean;
      isSecure?: boolean;
      sent?: string;
    },
  ]
>([
  ["a page that no route has", true, {}],
  ["an error page that no route has", true, { status: 404 }],
  ["the answer to a form", true, { page: "parametric", sent: "name=Ada" }],
  ["a page that a route has", false, { page: "parametric" }],
  ["the web build", false, { body: `<script>${MARK} = 1</script>` }],
  [
    "the web build as the answer to a form",
    false,
    { body: `<script>${MARK} = 1</script>`, sent: "name=Ada" },
  ],
  ["text", false, { headers: { "content-type": "text/plain" } }],
  ["a page in an app without a framework", false, { mark: null }],
  ["a page over http in a release build", false, { isSecure: false }],
  ["an ok page after another one", true, { isServerPage: true }],
  [
    "an error page after another one",
    false,
    { status: 404, isServerPage: true },
  ],
])(
  "decides whether the server's answer is a page of its own: %s",
  async ([, isShown, given]) => {
    const { status = 200, body = "<h1>Hi</h1>", headers = HTML } = given;
    const { mark = MARK, page = null, isServerPage = false } = given;
    const { isSecure = true, sent = null } = given;
    const before = { ...engine };
    const { isRead } = answers;
    const { current } = browserFetch;
    const warned = vi.spyOn(console, "warn").mockReturnValue();
    vi.stubGlobal("isSecureContext", isSecure);
    Object.assign(engine, { mark, isServerPage, pageAt: () => page });
    answers.isRead = false;
    browserFetch.current = async () => new Response(body, { status, headers });
    try {
      expect(
        await ask({
          url: new URL(`${APP}/page`),
          initiator: sourceOf(document),
          body: sent,
          signal: new AbortController().signal,
        }),
      ).toMatchObject({ kind: "start", answer: { status, isShown } });
    } finally {
      Object.assign(engine, before);
      answers.isRead = isRead;
      browserFetch.current = current;
      vi.unstubAllGlobals();
      warned.mockRestore();
    }
  },
);
