import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { HeadlessHost } from "@nativium/core/internal/dev";
import { byCodeUnit } from "@nativium/core/internal/output";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, expect, inject, it, vi } from "vitest";
import { releaseCopy } from "./frameworks/release.ts";
import { openOwnChromium } from "./own-chromium.ts";

type Run = (code: string) => Promise<unknown>;
type Side = "app" | "chromium" | "own chromium";
type Answers = { log: Array<string>; origin: string };

const counter = fileURLToPath(
  new URL("../../../apps/counter", import.meta.url),
);
const PAGES = `({ "/": "Home", "/welcome": "Welcome", "/profile": "Profile" })`;
const SOURCE = `(async () => {
  const visits = JSON.parse(sessionStorage.getItem("visits") ?? "[]");
  const me = await fetch("/api/me").then((answer) => answer.json()).catch(() => null);
  document.body.innerHTML = "<h1>" + (${PAGES}[location.pathname] ?? "Not found") + "</h1>";
  visits.push([location.pathname + location.search, me?.user ?? null]);
  sessionStorage.setItem("visits", JSON.stringify(visits));
  globalThis.user = String(me?.user);
  globalThis.isReady = true;
})();`;
const HTML = `<!doctype html><html><body><script>${SOURCE}</script></body></html>`;
const out = mkdtempSync(path.join(tmpdir(), "sn-server-addresses-"));
const servers: Array<Server> = [];
const built = { native: "", company: "" };

async function listen(
  answer: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<number> {
  const server = createServer(answer);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  return (server.address() as AddressInfo).port;
}

function redirect(
  response: ServerResponse,
  location: string,
  { status = 302, cookie = "" } = {},
): void {
  response.writeHead(status, {
    location,
    ...(cookie !== "" && { "set-cookie": cookie }),
  });
  response.end();
}

function logout(origin: string): string {
  return `${built.company}/logout?client_id=app&redirect_uri=${encodeURIComponent(`${origin}/welcome`)}`;
}

const ROUTES: Record<
  string,
  (response: ServerResponse, origin: string, url: URL) => void
> = {
  "/auth/start": (response, origin) => {
    redirect(
      response,
      `${built.company}/authorize?client_id=app&redirect_uri=${encodeURIComponent(`${origin}/auth/callback`)}`,
    );
  },
  "/auth/callback": (response) => {
    redirect(response, "/welcome", {
      cookie: "session=ada; Path=/; HttpOnly; SameSite=Lax",
    });
  },
  "/auth/sign-out": (response) => {
    redirect(response, "/", { cookie: "session=; Path=/; Max-Age=0" });
  },
  "/out": (response, origin) => {
    redirect(response, logout(origin), {
      cookie: "session=; Path=/; Max-Age=0",
    });
  },
  "/again": (response) => {
    redirect(response, "/profile", { status: 307 });
  },
  "/saved": (response) => {
    redirect(response, "/profile", { status: 303 });
  },
  "/cookies": (response) => {
    response.setHeader("set-cookie", [
      "strict=1; Path=/; SameSite=Strict",
      "lax=1; Path=/; SameSite=Lax",
    ]);
    response.end();
  },
  "/clear": (response, _, url) => {
    response.setHeader("clear-site-data", url.searchParams.get("types") ?? "");
    response.setHeader("set-cookie", "session=; Path=/; Max-Age=0");
    response.end();
  },
  "/nothing": (response) => {
    response.writeHead(204);
    response.end();
  },
  "/file": (response) => {
    response.writeHead(200, {
      "content-type": "text/plain",
      "content-disposition": 'attachment; filename="notes.txt"',
    });
    response.end("notes");
  },
};

async function serve(native: string | null): Promise<Answers> {
  const log: Array<string> = [];
  const port = await listen((request, response) => {
    const origin = `http://${request.headers.host ?? ""}`;
    const url = new URL(request.url ?? "/", origin);
    const file = native == null ? null : path.join(native, url.pathname);
    if (file != null && existsSync(file) && statSync(file).isFile()) {
      response.end(readFileSync(file));
      return;
    }
    const cookie = request.headers.cookie ?? "";
    if (url.pathname === "/api/me") {
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({ user: /session=(\w+)/.exec(cookie)?.[1] ?? null }),
      );
      return;
    }
    if (url.pathname === "/favicon.ico") {
      response.writeHead(404);
      response.end();
      return;
    }
    let body = "";
    request.on("data", (chunk) => {
      body += String(chunk);
    });
    request.on("end", () => {
      const site = String(request.headers["sec-fetch-site"]);
      const purpose = request.headers["sec-purpose"];
      const sent =
        purpose == null
          ? body
          : `${String(purpose)} ${cookie.split("; ").toSorted(byCodeUnit).join(",")}`;
      log.push(`${request.method} ${url.pathname} ${site} ${sent}`.trim());
      const route = ROUTES[url.pathname];
      if (route != null) {
        route(response, origin, url);
        return;
      }
      setTimeout(
        () => {
          response.setHeader("content-type", "text/html");
          response.end(HTML);
        },
        url.pathname === "/slow" ? 1500 : 0,
      );
    });
  });
  return { log, origin: `http://127.0.0.1:${port}` };
}

beforeAll(async () => {
  const port = await listen((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const code = url.pathname === "/logout" ? "" : "?code=1";
    redirect(response, `${url.searchParams.get("redirect_uri") ?? "/"}${code}`);
  });
  built.company = `http://localhost:${port}`;
  built.native = await releaseCopy(counter, out);
  appendFileSync(path.join(built.native, "main.js"), `\n${SOURCE}`);
}, 600_000);

afterAll(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  rmSync(out, { recursive: true, force: true });
});

const cleanups: Array<() => Promise<void> | void> = [];

async function open(side: Side): Promise<Answers & { run: Run }> {
  if (side === "chromium") {
    const server = await serve(null);
    const browser = await chromium.connect(inject("chromium"));
    cleanups.push(async () => browser.close());
    const page = await browser.newPage(inject("phone").context);
    await page.goto(`${server.origin}/`);
    return { ...server, run: async (code) => page.evaluate(code) };
  }
  if (side === "own chromium") {
    const server = await serve(null);
    const own = await openOwnChromium(
      `${server.origin}/`,
      inject("phone").args,
    );
    cleanups.push(own.close);
    return { ...server, run: own.run };
  }
  const server = await serve(built.native);
  const host = new HeadlessHost(`${server.origin}/`, {
    script: path.join(built.native, "main.js"),
  });
  cleanups.push(() => {
    host.close();
  });
  await host.start();
  return { ...server, run: async (code) => host.evaluate(code) };
}

async function ready(run: Run, hasLeft = false): Promise<void> {
  await vi.waitFor(
    async () => {
      if (hasLeft) expect(await run("location.pathname")).not.toBe("/");
      expect(await run("globalThis.isReady")).toBe(true);
    },
    { timeout: 20_000 },
  );
}

const HEAR = `globalThis.heard = [];
for (const type of ["navigate", "navigatesuccess", "navigateerror"])
  navigation.addEventListener(type, (event) => {
    heard.push(type);
    event.signal?.addEventListener("abort", () => heard.push("abort"));
  });`;

async function walk(
  side: Side,
  { before, act }: { before?: string; act: string },
): Promise<unknown> {
  const { log, run } = await open(side);
  await ready(run);
  if (before != null) await run(before);
  await run(`sessionStorage.removeItem("visits")`);
  await run(HEAR);
  const entries = Number(await run("history.length"));
  log.length = 0;
  await run(`void setTimeout(() => { ${act} }, 0)`);
  await new Promise((resolve) => setTimeout(resolve, 2500));
  await ready(run);
  return {
    visits: JSON.parse(
      String(await run(`sessionStorage.getItem("visits") ?? "[]"`)),
    ) as unknown,
    requests: [...log],
    shown: await run(
      `location.pathname + location.search + " " + document.querySelector("h1")?.textContent`,
    ),
    heard: await run("globalThis.heard?.join() ?? null"),
    added: Number(await run("history.length")) - entries,
  };
}

const SIGN_IN = `fetch("/auth/callback").then(() => true)`;
const FORM = (action: string, method = "post"): string =>
  `document.body.insertAdjacentHTML("beforeend", "<form method=${method} action='${action}'><input name=text value=hi></form>"); document.querySelector("form").requestSubmit()`;

it.each<[name: string, steps: { before?: string; act: string }]>([
  [
    "a link to an address that redirects",
    {
      act: `document.body.insertAdjacentHTML("beforeend", "<a href='/auth/callback'>x</a>"); document.querySelector("a").click()`,
    },
  ],
  ["location.href", { act: `location.href = "/auth/callback"` }],
  ["location.replace()", { act: `location.replace("/auth/callback")` }],
  [
    "an address that sends to another company and back",
    { act: `location.href = "/auth/start"` },
  ],
  ["signing out", { before: SIGN_IN, act: `location.href = "/auth/sign-out"` }],
  [
    "a form that posts to an address that sends to another company",
    { act: FORM("/auth/start") },
  ],
  ["a form whose answer is a page", { act: FORM("/profile") }],
  ["a form with a 303 answer", { act: FORM("/saved") }],
  ["a form with a 307 answer", { act: FORM("/again") }],
  ["a form that gets", { act: FORM("/profile", "get") }],
  ["an answer without content", { act: `location.href = "/nothing"` }],
  ["an answer to save", { act: `location.href = "/file"` }],
  [
    "a second navigation while the first one waits",
    {
      act: `location.href = "/slow"; setTimeout(() => { location.href = "/welcome"; }, 300)`,
    },
  ],
  ...[
    'history.replaceState(null, "", "/?changed")',
    'history.pushState(null, "", "/?pushed")',
    'location.hash = "#part"',
    'navigation.addEventListener("navigate", (event) => { event.intercept(); }); navigation.navigate("/own")',
    "history.back()",
    'navigation.addEventListener("navigate", (event) => { event.preventDefault(); }); location.href = "/welcome"',
  ].map((code): [string, { before?: string; act: string }] => [
    `${code} while a navigation waits`,
    {
      before: 'history.pushState(null, "", "/?before")',
      act: `location.href = "/slow"; setTimeout(() => { ${code}; }, 300)`,
    },
  ]),
])(
  "does what Chromium does for %s",
  async (_, steps) => {
    try {
      const [app, web] = await Promise.all([
        walk("app", steps),
        walk("chromium", steps),
      ]);
      expect(app).toEqual(web);
    } finally {
      for (const close of cleanups.splice(0)) await close();
    }
  },
  60_000,
);

async function activate(
  side: Side,
  {
    page,
    act,
    setUp = `fetch("/cookies").then(() => true)`,
  }: { page: string; act: string; setUp?: string },
): Promise<{
  before: Array<string>;
  after: Array<string>;
  shown: unknown;
  isActivated: unknown;
}> {
  const { log, run } = await open(side);
  await ready(run);
  await run(setUp);
  log.length = 0;
  await run(`void setTimeout(() => {
    const rules = document.createElement("script");
    rules.type = "speculationrules";
    rules.textContent = JSON.stringify({ prerender: [{ urls: [${JSON.stringify(page)}] }] });
    document.head.append(rules);
  }, 300);
  void setTimeout(() => { ${act} }, 4000)`);
  await new Promise((resolve) => setTimeout(resolve, 3500));
  const before = log.splice(0);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  await ready(run, true);
  return {
    before,
    after: [...log],
    shown: await run(
      `[location.pathname, document.querySelector("h1").textContent, globalThis.user].join()`,
    ),
    isActivated: await run(
      `performance.getEntriesByType("navigation")[0].activationStart > 0`,
    ),
  };
}

it.each<
  [name: string, page: string, act: string, requests: Array<string> | null]
>([
  ["a link leads to it", "/slow", `location.href = "/slow"`, null],
  [
    "a link leads to an address that redirects to it",
    "/auth/callback",
    `location.href = "/auth/callback"`,
    null,
  ],
  [
    "a form's POST is answered there",
    "/profile",
    FORM("/profile"),
    ["POST /profile same-origin text=hi"],
  ],
  [
    "a form's POST redirects there",
    "/profile",
    FORM("/saved"),
    ["POST /saved same-origin text=hi", "GET /profile same-origin"],
  ],
  [
    "signing in redirects there",
    "/welcome",
    `location.href = "/auth/callback"`,
    ["GET /auth/callback same-origin", "GET /welcome same-origin"],
  ],
])(
  "prerenders a page and shows what Chromium does when %s",
  async (_, page, act, requests) => {
    try {
      const [app, web] = await Promise.all([
        activate("app", { page, act }),
        activate("own chromium", { page, act }),
      ]);
      expect([app.before, app.shown, app.isActivated]).toEqual([
        web.before,
        web.shown,
        web.isActivated,
      ]);
      for (const request of app.before)
        expect(request).toMatch(/ none prefetch;prerender .*strict=1/u);
      expect([app.isActivated, app.after]).toEqual([
        requests == null,
        requests ?? [],
      ]);
    } finally {
      for (const close of cleanups.splice(0)) await close();
    }
  },
  60_000,
);

it.each<[name: string, act: (company: string) => string]>([
  ["an address that redirects to the company", () => `location.href = "/out"`],
  [
    "fetch() before going to the company",
    (company) =>
      `fetch("/clear?types=").then(() => { location.href = ${JSON.stringify(company)}.replace("ORIGIN", encodeURIComponent(location.origin)); })`,
  ],
])(
  "shows nobody's page, as Chromium does, after signing out through a company's own page with %s",
  async (_, act) => {
    const company = `${built.company}/logout?client_id=app&redirect_uri=ORIGIN%2Fwelcome`;
    const steps = { page: "/welcome", setUp: SIGN_IN, act: act(company) };
    try {
      const [app, web] = await Promise.all([
        activate("app", steps),
        activate("own chromium", steps),
      ]);
      expect([app.before, app.shown, app.isActivated]).toEqual([
        web.before,
        web.shown,
        web.isActivated,
      ]);
      expect([app.before.length, app.shown, app.isActivated]).toEqual([
        1,
        "/welcome,Welcome,null",
        false,
      ]);
    } finally {
      for (const close of cleanups.splice(0)) await close();
    }
  },
  60_000,
);

it.each<[types: string, isDropped: boolean, options?: string]>([
  ["", false],
  [`"prerenderCache"`, true],
  [`"cookies", "cache"`, true],
  [`"*"`, true],
  [`"cookies"`, false],
  [`"prefetchCache"`, false],
  ["prerenderCache", false],
  [`"prerenderCache"`, false, `{ credentials: "omit" }`],
])(
  "keeps or drops a prerendered page as Chromium does after signing out with Clear-Site-Data: %s, %s, %s",
  async (types, isDropped, options = "{}") => {
    const steps = {
      page: "/welcome",
      setUp: SIGN_IN,
      act: `fetch("/clear?types=" + encodeURIComponent(${JSON.stringify(types)}), ${options}).then(() => { setTimeout(() => { location.href = "/welcome"; }, 500); })`,
    };
    try {
      const [app, web] = await Promise.all([
        activate("app", steps),
        activate("own chromium", steps),
      ]);
      expect([app.shown, app.isActivated]).toEqual([
        web.shown,
        web.isActivated,
      ]);
      expect([app.isActivated, app.after.slice(1)]).toEqual([
        !isDropped,
        isDropped ? ["GET /welcome same-origin"] : [],
      ]);
    } finally {
      for (const close of cleanups.splice(0)) await close();
    }
  },
  60_000,
);
