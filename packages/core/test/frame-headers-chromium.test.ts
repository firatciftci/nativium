import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const CSP = "content-security-policy";
const REPORTED = "content-security-policy-report-only";
const XFO = "x-frame-options";

type Headers = Record<string, string | Array<string>>;

function report(what: string): string {
  return `try { parent.ran.push('${what}') } catch {}`;
}

const PAGE = `<!doctype html><body><p onclick="${report("onclick")}">page</p><script>${report("inline")}</script><script nonce=a>${report("nonce")}</script><script src="/script.js"></script></body>`;

function outerPage(source: string, isRemoved: boolean): string {
  return `<!doctype html><body><p>outer</p><script>addEventListener('DOMContentLoaded', () => { ${report("DOMContentLoaded")} }); addEventListener('load', () => { ${report("load")} });</script><iframe src="${source}"></iframe>${isRemoved ? "<script>document.querySelector('iframe').remove()</script>" : ""}</body>`;
}

function scriptsOf(where: string): string {
  return ["", "app", "page"]
    .map(
      (nonce) =>
        `<script nonce="${nonce}">try { top.ran.push("${where} ${nonce}") } catch {}</script>`,
    )
    .join("");
}

function workerScript(other: string): string {
  return `
addEventListener("install", () => { skipWaiting(); });
addEventListener("activate", (event) => { event.waitUntil(clients.claim()); });
const crossOrigin = () => fetch("${other}/page", { mode: "cors" });
const cached = async () => {
  const cache = await caches.open("pages");
  await cache.put("/cached", await crossOrigin());
  return cache.match("/cached");
};
const answers = {
  "/worker-same": () => fetch("/page"),
  "/worker-cors": crossOrigin,
  "/worker-clone": async () => (await crossOrigin()).clone(),
  "/worker-cache": cached,
};
addEventListener("fetch", (event) => {
  const answer = answers[new URL(event.request.url).pathname];
  if (answer != null) event.respondWith(answer());
});`;
}

const held: { headers: Headers; other: string } = { headers: {}, other: "" };
const REDIRECTS: Record<string, string> = {
  "/redirect": "/plain",
  "/to": "/page",
};
const requests: Array<string> = [];

function listen(): Server {
  return createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://host",
    );
    requests.push(pathname);
    response.setHeader("access-control-allow-origin", "*");
    if (pathname === "/script.js" || pathname === "/worker.js") {
      response.setHeader("content-type", "text/javascript");
      response.end(
        pathname === "/script.js"
          ? report("external")
          : workerScript(held.other),
      );
      return;
    }
    response.setHeader("content-type", "text/html");
    const policy = searchParams.get("policy");
    if (policy != null) response.setHeader(CSP, policy);
    if (pathname === "/redirect" || pathname === "/page")
      for (const [name, value] of Object.entries(held.headers))
        response.setHeader(name, value);
    const location =
      pathname === "/away" ? `${held.other}/plain` : REDIRECTS[pathname];
    if (location != null) response.writeHead(302, { location });
    switch (pathname) {
      case "/scripts": {
        response.end(
          `<!doctype html><body>${scriptsOf("scripts")}<iframe src="/inner"></iframe><iframe srcdoc="${scriptsOf("nested srcdoc").replaceAll('"', "&quot;")}"></iframe></body>`,
        );
        break;
      }
      case "/inner": {
        response.end(`<!doctype html><body>${scriptsOf("inner")}</body>`);
        break;
      }
      case "/outer": {
        response.end(
          outerPage(
            searchParams.get("source") ?? "",
            searchParams.has("removed"),
          ),
        );
        break;
      }
      default: {
        response.end(
          pathname.startsWith("/app/") ? "<!doctype html><body></body>" : PAGE,
        );
      }
    }
  });
}

const servers = [listen(), listen()];
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
const [origin = "", other = ""] = servers.map(
  (server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
);
held.other = other;
const APP = `${origin}/app/index.html`;

afterAll(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

const CASES: Array<Headers> = [
  {},
  { [CSP]: "sandbox" },
  { [CSP]: "sandbox allow-scripts" },
  { [CSP]: "SandBox ALLOW-SCRIPTS" },
  { [CSP]: "sandbox allow-same-origin" },
  { [CSP]: "sandbox allow-same-origin allow-scripts" },
  { [CSP]: "default-src 'self'; sandbox allow-same-origin allow-scripts" },
  { [CSP]: "script-src 'none'" },
  { [CSP]: "script-src 'self'" },
  { [CSP]: "script-src 'nonce-a'" },
  { [CSP]: "default-src 'none'" },
  { [CSP]: ["script-src 'self'", "script-src 'nonce-a'"] },
  { [CSP]: "script-src 'self', sandbox allow-scripts" },
  { [CSP]: "sandbox allow-same-origin, sandbox allow-scripts" },
  { [REPORTED]: "sandbox" },
  { [REPORTED]: "script-src 'none'" },
  { [CSP]: "frame-ancestors 'none'" },
  { [CSP]: "frame-ancestors 'self'" },
  { [CSP]: "frame-ancestors" },
  { [CSP]: "frame-ancestors https://other.test" },
  { [CSP]: `frame-ancestors ${origin}` },
  { [CSP]: `frame-ancestors ${origin}/` },
  { [CSP]: `frame-ancestors ${origin}/app/` },
  { [CSP]: `frame-ancestors ${origin}/app/index.html` },
  { [CSP]: `frame-ancestors ${origin}/other/` },
  { [CSP]: "frame-ancestors *" },
  { [REPORTED]: "frame-ancestors 'none'" },
  { [CSP]: "frame-ancestors 'self'", [XFO]: "DENY" },
  { [REPORTED]: "frame-ancestors 'self'", [XFO]: "DENY" },
  { [XFO]: "DENY" },
  { [XFO]: " deny " },
  { [XFO]: "SAMEORIGIN" },
  { [XFO]: "ALLOWALL" },
  { [XFO]: "bogus" },
  { [XFO]: "" },
  { [XFO]: "ALLOW-FROM https://other.test" },
  { [XFO]: "SAMEORIGIN, SAMEORIGIN" },
  { [XFO]: "SAMEORIGIN, DENY" },
  { [XFO]: "bogus, SAMEORIGIN" },
  { [XFO]: "bogus, other" },
  { [XFO]: ["DENY", "bogus"] },
];

async function open([path, sandbox]: [string, string | null]): Promise<
  [boolean, string | null, Array<string>, number]
> {
  const ran: Array<string> = [];
  Object.assign(globalThis, { ran });
  document.querySelector("iframe")?.remove();
  const frame = document.createElement("iframe");
  if (sandbox != null) frame.setAttribute("sandbox", sandbox);
  let loads = 0;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`The frame at ${path} never loaded`));
    }, 5000);
    frame.addEventListener("load", () => {
      loads += 1;
      clearTimeout(timer);
      resolve();
    });
    frame.src = path;
    document.body.append(frame);
  });
  frame.contentDocument?.querySelector("p")?.click();
  await new Promise((resolve) => {
    setTimeout(resolve, 30);
  });
  return [
    frame.contentDocument != null,
    frame.contentDocument?.querySelector("p")?.textContent ?? null,
    ran,
    loads,
  ];
}

async function control(): Promise<void> {
  await navigator.serviceWorker.register("/worker.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  if (navigator.serviceWorker.controller != null) return;
  await new Promise((resolve) => {
    navigator.serviceWorker.addEventListener("controllerchange", resolve, {
      once: true,
    });
  });
}

async function exposed([path, names]: [string, Array<string>]): Promise<
  Array<string | null>
> {
  const { headers } = await fetch(path);
  return names.map((name) => headers.get(name));
}

async function isWindowClosed(path: string): Promise<boolean> {
  const opened = window.open("about:blank", "_blank");
  if (opened == null) throw new Error("No window opened");
  opened.location.href = path;
  await new Promise((resolve) => {
    setTimeout(resolve, 500);
  });
  const isClosed = opened.closed;
  opened.close();
  return isClosed;
}

function isolatedURL(
  { natives }: Headless,
  frame: HTMLIFrameElement | null,
): string | undefined {
  if (frame == null) return;
  try {
    return natives.frame(frame).attributes.get("src");
  } catch {}
}

function silenced(): () => void {
  const errors = vi.spyOn(console, "error").mockReturnValue();
  const warnings = vi.spyOn(console, "warn").mockReturnValue();
  return () => {
    errors.mockRestore();
    warnings.mockRestore();
  };
}

const WAYS: Array<[string, string | null, number]> = [
  ["/page", null, 3],
  ["/page", "allow-scripts allow-same-origin", 3],
  ["/page", "allow-same-origin", 3],
  ["/redirect", null, 1],
  ["/to", null, 3],
];

it.each(WAYS)(
  "applies the policies and the framing rules a frame's page is served with, as Chromium does: %s, sandbox %s",
  { timeout: 60_000 },
  async (path, sandbox, kindCount) => {
    const browser = await chromium.connect(inject("chromium"));
    const page = await browser.newPage();
    await page.goto(APP);
    const expected: Record<string, unknown> = {};
    for (const headers of CASES) {
      held.headers = headers;
      const seen = await page.evaluate(open, [path, sandbox] as [
        string,
        string | null,
      ]);
      const isShown = page.frames()[1]?.url().startsWith(origin) === true;
      expected[JSON.stringify(headers)] = [isShown, ...seen];
    }
    await browser.close();
    const app = launch(Counter, { url: APP });
    const restore = silenced();
    try {
      const found: Record<string, unknown> = {};
      for (const headers of CASES) {
        held.headers = headers;
        const seen = await open([path, sandbox]);
        const frame = document.querySelector("iframe");
        const url =
          frame?.contentDocument == null
            ? isolatedURL(app, frame)
            : frame.contentDocument.URL;
        found[JSON.stringify(headers)] = [
          url?.startsWith(origin) === true,
          ...seen,
        ];
      }
      expect(found).toEqual(expected);
      const kinds = new Set(
        Object.values(expected).map((result) =>
          JSON.stringify((result as Array<unknown>).slice(0, 2)),
        ),
      );
      expect(kinds.size).toBe(kindCount);
    } finally {
      await app.destroy();
      restore();
    }
  },
);

it("loads a frame's page around a nested frame that is refused, isolated, or redirected away, as Chromium does", async () => {
  const cases: Array<[Headers, string]> = [
    [{}, "/app/nested"],
    [{ [XFO]: "DENY" }, "/page"],
    [{ [CSP]: "frame-ancestors 'none'" }, "/page"],
    [{ [CSP]: "sandbox allow-scripts" }, "/page"],
    [{}, "/away"],
    [{}, "mailto:a@b.c"],
    [{}, "/page&removed"],
  ];
  const runAll = async (
    run: (
      path: string,
    ) => Promise<[boolean, string | null, Array<string>, number]>,
  ): Promise<Array<unknown>> => {
    const results: Array<unknown> = [];
    for (const [headers, source] of cases) {
      held.headers = headers;
      results.push(await run(`/outer?source=${source}`));
    }
    return results;
  };
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage();
  await page.goto(APP);
  const expected = await runAll(async (path) =>
    page.evaluate(open, [path, null] as [string, string | null]),
  );
  await browser.close();
  expect(expected).toEqual(
    cases.map(() => [true, "outer", ["DOMContentLoaded", "load"], 1]),
  );
  const app = launch(Counter, { url: APP });
  const restore = silenced();
  try {
    expect(await runAll(async (path) => open([path, null]))).toEqual(expected);
  } finally {
    await app.destroy();
    restore();
  }
});

it(
  "applies the headers of a page that a service worker answers from another origin, and keeps them from scripts, as Chromium does",
  { timeout: 60_000 },
  async () => {
    const paths = [
      "/worker-same",
      "/worker-cors",
      "/worker-clone",
      "/worker-cache",
    ];
    const sets: Array<Headers> = [
      {},
      { [XFO]: "DENY" },
      { [CSP]: "frame-ancestors 'none'" },
      { [CSP]: "script-src 'none'" },
      { [CSP]: "sandbox allow-scripts" },
      { [REPORTED]: "script-src 'none'" },
    ];
    const names = [CSP, REPORTED, XFO, "x-content-type-options"];
    const runAll = async (
      show: (args: [string, null]) => Promise<unknown>,
      read: (args: [string, Array<string>]) => Promise<unknown>,
    ): Promise<Record<string, unknown>> => {
      const results: Record<string, unknown> = {};
      for (const headers of sets) {
        held.headers = headers;
        for (const path of paths)
          results[`${JSON.stringify(headers)} ${path}`] = [
            await show([path, null]),
            await read([path, names]),
          ];
      }
      return results;
    };
    const browser = await chromium.connect(inject("chromium"));
    const page = await browser.newPage();
    await page.goto(APP);
    await page.evaluate(control);
    const expected = await runAll(
      async (args) => page.evaluate(open, args as [string, string | null]),
      async (args) => page.evaluate(exposed, args),
    );
    await browser.close();
    const app = launch(Counter, { url: APP });
    const restore = silenced();
    try {
      await control();
      const found = await runAll(open, exposed);
      expect(found).toEqual(expected);
      expect(found[`{"${XFO}":"DENY"} /worker-same`]).toEqual([
        [false, null, [], 1],
        [null, null, "DENY", null],
      ]);
      for (const path of ["/worker-cors", "/worker-clone", "/worker-cache"])
        expect(found[`{"${XFO}":"DENY"} ${path}`]).toEqual([
          [false, null, [], 1],
          [null, null, null, null],
        ]);
    } finally {
      await app.destroy();
      restore();
    }
  },
);

async function runFrames([markup, other]: [string, string]): Promise<
  Record<string, unknown>
> {
  const out: Record<string, unknown> = {};
  const settle = async (): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, 150);
    });
  const start = (): Array<string> => {
    const ran: Array<string> = [];
    Object.assign(globalThis, { ran });
    return ran;
  };
  const frame = document.createElement("iframe");
  const insert = (where: string): void => {
    const owner = frame.contentDocument;
    if (owner == null) return;
    for (const nonce of ["", "app", "page"]) {
      const script = owner.createElement("script");
      script.nonce = nonce;
      script.textContent = `top.ran.push("${where} ${nonce}")`;
      owner.body.append(script);
    }
  };
  const load = async (
    frame: HTMLIFrameElement,
    navigate: () => void,
  ): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`${frame.outerHTML} never loaded`));
      }, 5000);
      frame.addEventListener(
        "load",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      navigate();
    });
    await settle();
  };
  let ran = start();
  document.body.append(frame);
  insert("initial");
  out["the initial document"] = [...ran];
  ran = start();
  await load(frame, () => {
    frame.src = "/scripts";
  });
  out["a page over the initial document"] = [...ran].toSorted();
  ran = start();
  await load(frame, () => {
    frame.src = "about:blank";
  });
  insert("blank");
  out["about:blank over a page"] = [...ran];
  ran = start();
  await load(frame, () => {
    frame.srcdoc = markup;
  });
  out["srcdoc over about:blank"] = [...ran];
  frame.remove();
  const sources = Object.entries({
    srcdoc: { srcdoc: markup },
    blob: {
      src: URL.createObjectURL(new Blob([markup], { type: "text/html" })),
    },
    page: { src: "/inner" },
    "page with its own policy": {
      src: `/scripts?policy=${encodeURIComponent("script-src 'nonce-page'")}`,
    },
    "page that is sandboxed": {
      src: `/scripts?policy=${encodeURIComponent("sandbox allow-same-origin")}`,
    },
    "page that is isolated": {
      src: `/scripts?policy=${encodeURIComponent("sandbox allow-scripts")}`,
    },
    "page of another origin": { src: `${other}/inner` },
  });
  for (const [name, attributes] of sources) {
    ran = start();
    const added = document.createElement("iframe");
    for (const [key, value] of Object.entries(attributes))
      added.setAttribute(key, value);
    await load(added, () => {
      document.body.append(added);
    });
    out[name] = [added.contentDocument != null, [...ran].toSorted()];
    added.remove();
  }
  return out;
}

it.each([
  "script-src 'nonce-app'",
  "script-src 'nonce-app'; frame-src 'self' blob:",
  "script-src 'nonce-app'; child-src 'self' blob:",
])(
  "applies the app's policy to the frames it writes itself, and a page's own policy to a page, as Chromium does: %s",
  { timeout: 60_000 },
  async (policy) => {
    held.headers = {};
    const argument: [string, string] = [scriptsOf("written"), other];
    const url = `${APP}?policy=${encodeURIComponent(policy)}`;
    const browser = await chromium.connect(inject("chromium"));
    const page = await browser.newPage();
    await page.goto(url);
    const expected = await page.evaluate(runFrames, argument);
    await browser.close();
    const app = launch(Counter, { url, contentSecurityPolicy: policy });
    const restore = silenced();
    try {
      expect(await runFrames(argument)).toEqual(expected);
    } finally {
      await app.destroy();
      restore();
    }
  },
);

it("keeps a window open when its page is isolated, as Chromium does, and doesn't run the page in the app", async () => {
  held.headers = { [CSP]: "sandbox allow-scripts" };
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage();
  await page.goto(APP);
  requests.length = 0;
  expect(await page.evaluate(isWindowClosed, "/page")).toBe(false);
  expect(requests).toContain("/page");
  await browser.close();
  const app = launch(Counter, { url: APP });
  const warnings = vi.spyOn(console, "warn").mockReturnValue();
  try {
    requests.length = 0;
    expect(await isWindowClosed("/page")).toBe(false);
    expect(requests).toEqual(["/page"]);
    expect(warnings.mock.calls.flat()).toEqual([
      expect.stringContaining(`'${origin}/page' isn't shown`),
    ]);
  } finally {
    await app.destroy();
    warnings.mockRestore();
  }
});

it("doesn't apply framing rules to a window, but keeps its policies", async () => {
  held.headers = {
    [CSP]: "script-src 'none'; frame-ancestors 'none'",
    [XFO]: "DENY",
  };
  const app = launch(Counter, { url: APP });
  const errors = vi.spyOn(console, "error").mockReturnValue();
  try {
    const ran: Array<string> = [];
    Object.assign(globalThis, { ran });
    const opened = window.open("about:blank", "_blank");
    if (opened == null) throw new Error("No window opened");
    opened.location.href = `${origin}/page`;
    await vi.waitFor(() => {
      expect(opened.document.querySelector("p")?.textContent).toBe("page");
      expect(opened.document.readyState).toBe("complete");
    });
    expect(ran).toEqual([]);
    expect(
      errors.mock.calls.filter(([text]) => /fram/iu.test(String(text))),
    ).toEqual([]);
    opened.close();
  } finally {
    await app.destroy();
    errors.mockRestore();
  }
});
