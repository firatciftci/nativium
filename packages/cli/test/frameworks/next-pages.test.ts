import type { AddressInfo } from "node:net";
import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import { execFile } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import {
  devServer,
  releaseBundle,
  rendersWithoutOrigin,
  SETTLE,
  stop,
  tap,
  text,
  walkRoutes,
  webServer,
} from "./harness.ts";
import { testRedirects } from "./redirects.ts";
import { copyApp, env } from "./release.ts";
import {
  overHttp,
  refuseServedPages,
  showServedPages,
  signIn,
  staysOffline,
} from "./served-pages.ts";
import { testOnVm } from "./vm.ts";

type Run = (code: string) => unknown;
type Answer = {
  status?: number;
  page: string;
  headers?: Record<string, string>;
};

const root = fileURLToPath(
  new URL("../../../../frameworks/next-pages", import.meta.url),
);
const SCREEN = `[location.pathname + location.search, ${text("h1")}, ${text(".message")}, ${text(".path")}].join(" | ")`;
const LINKS = {
  about: "/about | About | From the server | en /about",
  post: "/posts/first | Post | first | ",
  news: "/news/second | Post | second | ",
  docs: "/docs/a/b | Docs | a / b | ",
  initial: "/initial | Initial | From the app | ",
  item: "/item/7?tab=notes | Item | true 7 notes app | ",
  turkish: "/tr/about | About | Sunucudan | tr /about",
  missing: "/missing | Not found |  | ",
  broken: "/broken | Failed: 500 |  | ",
  members:
    "/about?from=members | About | From the server | en /about?from=members",
};
const ADDRESSES = {
  "/about": LINKS.about,
  "/posts/first": LINKS.post,
  "/news/second": LINKS.news,
  "/docs/a/b": LINKS.docs,
  "/initial": "/initial | Initial | From the server | ",
  "/item/7?tab=notes": LINKS.item,
  "/tr/about": LINKS.turkish,
  "/missing": LINKS.missing,
  "/broken": LINKS.broken,
  "/members": LINKS.members,
  "/old": "/about | About | From the server | en /about",
  "/about?to=login":
    "/about?from=login | About | From the server | en /about?from=login",
  "/hello.html": "/hello.html | Hello | Hello 0px | ",
  "/api/page": "/api/page | Sign in | From an API route | ",
};

const STORED: Record<
  string,
  { flags: string; isStored?: boolean; isShown?: boolean }
> = {
  getStaticProps: { flags: '"gsp":true', isStored: true },
  "no data function": { flags: '"autoExport":true,"nextExport":true' },
  getServerSideProps: { flags: '"gssp":true' },
  "getInitialProps in _app": { flags: '"gsp":true,"appGip":true' },
  "a preview": { flags: '"gsp":true,"isPreview":true' },
  "a fallback": { flags: '"gsp":true,"isFallback":true', isShown: false },
  "an app with middleware": {
    flags: '"gsp":true,"__vinext":{"hasMiddleware":true}',
  },
  "an app with rewrites": {
    flags: '"gsp":true,"__vinext":{"hasRewrites":true}',
  },
};

const PUSHES = {
  "a hash link": {
    push: 'location.hash = "#more"',
    address: "/#more",
    back: "/ Next.js",
  },
  "a shallow push": {
    push: 'void next.router.push("/?tab=notes", undefined, { shallow: true })',
    address: "/?tab=notes",
    back: null,
  },
};

function withFlags(page: string, flags: string): string {
  return page
    .replace(/,"__vinext":\{[^}]*\}/, "")
    .replace('"gsp":true', () => flags);
}
const MODULE = '{ "type": "module", "exports": "./index.js" }';
const PACKAGES = {
  "pages/packaged.tsx": `
import { usePath } from "site-nav";
import { address } from "site-tools";
export const getServerSideProps = async () => ({ props: { isOutside: address.endsWith("/site-tools/index.js") } });
export default function Packaged({ isOutside }: { isOutside: boolean }) {
  return <main><h1>{usePath()} {String(isOutside)}</h1></main>;
}`,
  "node_modules/site-nav/package.json": MODULE,
  "node_modules/site-nav/index.js": 'export { usePath } from "site-router";',
  "node_modules/site-router/package.json": MODULE,
  "node_modules/site-router/index.js": `
import { useRouter } from "next/router";
export const usePath = () => useRouter().asPath;`,
  "node_modules/site-tools/package.json": MODULE,
  "node_modules/site-tools/index.js": "export const address = import.meta.url;",
};
const INTERNAL_IMPORTS = {
  "pages/inside.tsx": `
import Link from "next/dist/client/link";
import { useRouter } from "next/dist/client/router";
import Head from "next/dist/shared/lib/head";
export const getServerSideProps = async () => ({ props: {} });
export default function Inside() {
  return <main><Head><title>Inside</title></Head><h1>{useRouter().asPath}</h1><Link className="home" href="/">Home</Link></main>;
}`,
  "app/within/page.tsx": `
import { cookies } from "next/dist/server/request/cookies";
import { Path } from "./path";
export default async function Within() {
  return <main><h1><Path /> {(await cookies()).size}</h1></main>;
}`,
  "app/within/path.tsx": `
"use client";
import { usePathname } from "next/dist/client/components/navigation";
export function Path() {
  return usePathname();
}`,
};

async function changed(
  upstream: string,
  change: (path: string, page: string) => Answer | Promise<Answer>,
): Promise<{ origin: string; close: () => void }> {
  const server = createServer((request, response) => {
    void (async () => {
      const url = request.url ?? "/";
      const answer = await fetch(new URL(url, upstream), {
        redirect: "manual",
      });
      const { status, page, headers } = await change(url, await answer.text());
      const location = answer.headers.get("location");
      response.writeHead(status ?? answer.status, {
        ...(location != null && { location }),
        "content-type": answer.headers.get("content-type") ?? "text/html",
        "cache-control": "no-cache",
        ...headers,
      });
      response.end(page);
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

function aboutScreen(message: string): string {
  return `/about | About | ${message} | en /about`;
}

function contentsOf(folder: string): string {
  return readdirSync(folder)
    .map((name) => readFileSync(path.join(folder, name), "latin1"))
    .join("");
}

async function delay(time: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, time);
  });
}

async function showsItem(host: HeadlessHost, expected: string): Promise<void> {
  await vi.waitFor(() => {
    expect(host.evaluate(text("li"))).toBe(expected);
  }, SETTLE);
}

async function shows(run: Run, expected: string): Promise<void> {
  await vi.waitFor(async () => {
    expect(await run(SCREEN)).toBe(expected);
  }, SETTLE);
}

async function walk(
  run: Run,
  act: (selector: string) => unknown,
): Promise<void> {
  await walkRoutes("Next.js", run, act);
  await act(".greet");
  await vi.waitFor(async () => {
    expect(await run(text(".greeting"))).toBe("Hello from the server, Ada");
  }, SETTLE);
}

async function inDevelopment(
  app: string,
  use: (run: Run, tapOn: (selector: string) => unknown) => Promise<void>,
): Promise<void> {
  const { child, output, started } = devServer(app, ["headless"]);
  let controller: Controller | null = null;
  try {
    const connected = await Controller.connect(await started);
    controller = connected;
    await use(
      async (code) => connected.drive("eval", [code], "headless"),
      async (selector) => connected.drive("tap", [selector], "headless"),
    );
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    controller?.close();
    await stop(child);
  }
}

it("runs a Pages Router app in development", async () => {
  await inDevelopment(root, walk);
}, 300_000);

it("shows answers that aren't Next.js pages in development", async () => {
  await inDevelopment(root, showServedPages);
}, 300_000);

describe("a release build of a Pages Router app", () => {
  const out = mkdtempSync(path.join(tmpdir(), "nativium-next-pages-"));
  let bundle = "";
  let origin = "";
  let server: ReturnType<typeof webServer> | null = null;

  async function open(
    run: (host: HeadlessHost) => Promise<void>,
    { from = origin, cache = ":memory:" } = {},
  ): Promise<void> {
    const host = new HeadlessHost(from, {
      script: path.join(bundle, "main.js"),
      cache,
    });
    try {
      await host.start();
      await vi.waitFor(() => {
        expect(host.evaluate(text("h1"))).toBe("Next.js");
      }, SETTLE);
      await run(host);
    } finally {
      host.close();
    }
  }

  beforeAll(async () => {
    const built = await releaseBundle(root, out);
    ({ bundle } = built);
    server = webServer(built.app, ["start", "--port", "0"], {
      script: path.join(built.app, "node_modules/vinext/dist/cli.js"),
    });
    const address = await server.started;
    origin = address.replace("0.0.0.0", "localhost");
  }, 600_000);

  afterAll(async () => {
    if (server != null) await stop(server.child);
    rmSync(out, { recursive: true, force: true });
  });

  it("shows its first page without a connection", async () => {
    await rendersWithoutOrigin(bundle, "Next.js");
  }, 120_000);

  it("stays in the app when a page can't be asked for without a connection", async () => {
    await staysOffline(bundle, "Failed: 500");
  }, 120_000);

  it("walks its pages and calls an API route", async () => {
    await open(async (host) =>
      walk(
        (code) => host.evaluate(code),
        (selector) => host.evaluate(tap(selector)),
      ),
    );
  }, 120_000);

  it("shows answers that aren't Next.js pages", async () => {
    await open(async (host) => showServedPages((code) => host.evaluate(code)));
  }, 120_000);

  it("signs in where an API route redirects to another origin", async () => {
    await open(async (host) => signIn(host, "/api/elsewhere"));
  }, 120_000);

  it("runs no answer that isn't a Next.js page when http could have changed it", async () => {
    await open(
      async (host) => {
        await refuseServedPages((code) => host.evaluate(code));
        expect(host.evaluate(SCREEN)).toBe("/hello.html | Failed: 500 |  | ");
      },
      { from: overHttp(origin) },
    );
  }, 120_000);

  it("keeps what the custom document adds", async () => {
    await open(async (host) => {
      expect(
        host.evaluate(
          `[document.documentElement.dataset.document, document.body.className, document.body.dataset.theme, document.querySelector("#overlays") != null, document.querySelector('meta[name="theme-color"]')?.content, document.title].join(" ")`,
        ),
      ).toBe("own light light true #ffffff Home");
    });
  }, 120_000);

  it.for([
    { answer: "a captive portal", status: 200 },
    { answer: "a proxy's error page", status: 502 },
  ])(
    "shows its own pages where $answer answers for the server",
    { timeout: 120_000 },
    async ({ status }) => {
      const folder = mkdtempSync(path.join(tmpdir(), "nativium-next-pages-"));
      const cache = path.join(folder, "cache.db");
      let isBlocked = false;
      const front = await changed(origin, (_, page) =>
        isBlocked
          ? { status, page: "<h1>Sign in to the Wi-Fi</h1>" }
          : {
              page: withFlags(page, '"gsp":true').replaceAll(
                "Item 1",
                "Item 9",
              ),
            },
      );
      const start = { from: front.origin, cache };
      try {
        await open(async (host) => {
          await showsItem(host, "Item 9");
          await vi.waitFor(() => {
            expect(contentsOf(folder)).toContain("Item 9");
          }, SETTLE);
        }, start);
        isBlocked = true;
        await open(async (host) => {
          host.evaluate("globalThis.isFirst = true");
          await delay(500);
          expect(
            host.evaluate(
              `[${text("h1")}, ${text("li")}, globalThis.isFirst].join(" ")`,
            ),
          ).toBe("Next.js Item 9 true");
          host.evaluate('location.href = "/about"');
          await shows(
            (code) => host.evaluate(code),
            "/about | Sign in to the Wi-Fi |  | ",
          );
        }, start);
        front.close();
        await open(async (host) => {
          await delay(500);
          expect(host.evaluate(text("li"))).toBe("Item 9");
        }, start);
      } finally {
        front.close();
        rmSync(folder, { recursive: true, force: true });
      }
    },
  );

  it("shows the server's new data at launch and keeps the page's state", async () => {
    const front = await changed(origin, (_, page) => ({
      page: page.replaceAll("Item 1", "Item 9"),
    }));
    try {
      await open(
        async (host) => {
          host.evaluate(tap(".count"));
          await showsItem(host, "Item 9");
          expect(host.evaluate(text(".count"))).toBe("Count: 1");
        },
        { from: front.origin },
      );
    } finally {
      front.close();
    }
  }, 120_000);

  it.for(Object.entries(STORED))(
    "stores the page it started on only if it's the same for everyone: %s",
    { timeout: 120_000 },
    async ([, { flags, isStored = false, isShown = true }]) => {
      const folder = mkdtempSync(path.join(tmpdir(), "nativium-next-pages-"));
      const cache = path.join(folder, "cache.db");
      const front = await changed(origin, (url, page) =>
        url.startsWith("/_next/data/")
          ? { status: 500, page: "{}" }
          : {
              page: withFlags(page, flags).replaceAll("Item 1", "Item 9"),
              headers: { "x-account": "Ada Lovelace" },
            },
      );
      try {
        await open(
          async (host) => {
            if (isShown) await showsItem(host, "Item 9");
            await delay(500);
            expect(host.evaluate(text("li"))).toBe(
              isShown ? "Item 9" : "Item 1",
            );
          },
          { from: front.origin, cache },
        );
        front.close();
        expect(contentsOf(folder).includes("Item 9")).toBe(isStored);
        expect(contentsOf(folder)).not.toContain("Ada Lovelace");
        await open(
          async (host) => {
            await delay(500);
            expect(host.evaluate(text("li"))).toBe(
              isStored ? "Item 9" : "Item 1",
            );
          },
          { from: front.origin, cache },
        );
      } finally {
        front.close();
        rmSync(folder, { recursive: true, force: true });
      }
    },
  );

  it.for(["before", "after"])(
    "drops a late launch answer that comes %s the router's next page",
    { timeout: 120_000 },
    async (order) => {
      const late = Promise.withResolvers<null>();
      const next = Promise.withResolvers<null>();
      const asked = { times: 0 };
      const front = await changed(origin, async (url, page) => {
        if (url === "/") {
          await late.promise;
          return { page: page.replaceAll("Item 1", "For Ada") };
        }
        if (!/^\/_next\/data\/[^/]+\/(?:index|en)\.json/.test(url))
          return { page };
        asked.times += 1;
        if (asked.times === 1) return { status: 500, page: "{}" };
        await next.promise;
        return { page };
      });
      try {
        await open(
          async (host) => {
            await vi.waitFor(() => {
              expect(asked.times).toBe(1);
            }, SETTLE);
            await delay(200);
            host.evaluate(
              'next.router.replace("/").then(() => { globalThis.isReplaced = true; })',
            );
            await vi.waitFor(() => {
              expect(asked.times).toBe(2);
            }, SETTLE);
            const settles = async (): Promise<void> => {
              next.resolve(null);
              await vi.waitFor(() => {
                expect(host.evaluate("globalThis.isReplaced")).toBe(true);
              }, SETTLE);
            };
            if (order === "after") await settles();
            late.resolve(null);
            await delay(500);
            expect(host.evaluate(text("li"))).toBe("Item 1");
            await settles();
            expect(host.evaluate(text("li"))).toBe("Item 1");
          },
          { from: front.origin },
        );
      } finally {
        late.resolve(null);
        next.resolve(null);
        front.close();
      }
    },
  );

  it.for(Object.entries(PUSHES))(
    "keeps the history entry of %s made before the launch's answer arrives",
    { timeout: 120_000 },
    async ([, { push, address, back }]) => {
      const asked = Promise.withResolvers<null>();
      const late = Promise.withResolvers<null>();
      const front = await changed(origin, async (url, page) => {
        if (url === "/")
          return { status: 307, page: "", headers: { location: "/about" } };
        if (url.startsWith("/_next/data/")) return { status: 500, page: "{}" };
        if (url === "/about") {
          asked.resolve(null);
          await late.promise;
        }
        return { page };
      });
      const screen = `[location.href.slice(location.origin.length), ${text("h1")}].join(" ")`;
      try {
        await open(
          async (host) => {
            await asked.promise;
            await delay(200);
            host.evaluate(push);
            await vi.waitFor(() => {
              expect(host.evaluate(screen)).toBe(`${address} Next.js`);
            }, SETTLE);
            late.resolve(null);
            await delay(500);
            expect(host.evaluate(screen)).toBe(`${address} Next.js`);
            if (back == null) return;
            host.evaluate("history.back()");
            await delay(500);
            expect(host.evaluate(screen)).toBe(back);
          },
          { from: front.origin },
        );
      } finally {
        late.resolve(null);
        front.close();
      }
    },
  );

  it("doesn't show a page that its server sandboxes", async () => {
    const front = await changed(origin, (_, page) => ({
      page,
      headers: { "content-security-policy": "sandbox allow-scripts" },
    }));
    try {
      await open(
        async (host) => {
          host.evaluate('location.href = "/about"');
          await shows(
            (code) => host.evaluate(code),
            "/about | Failed: 500 |  | ",
          );
        },
        { from: front.origin },
      );
    } finally {
      front.close();
    }
  }, 120_000);

  it("keeps the page a rewrite chose when the router can't ask for its data", async () => {
    const front = await changed(origin, async (url, page) => {
      if (url.startsWith("/_next/data/")) return { status: 500, page: "{}" };
      if (url !== "/about") return { page };
      const rewritten = await fetch(new URL("/posts/first", origin));
      return { page: await rewritten.text() };
    });
    const expected = "/about | Post | first | ";
    try {
      await open(
        async (host) => {
          host.evaluate('location.href = "/about"');
          await shows((code) => host.evaluate(code), expected);
          await delay(1000);
          expect(host.evaluate(SCREEN)).toBe(expected);
        },
        { from: front.origin },
      );
    } finally {
      front.close();
    }
  }, 120_000);

  it.each([
    ["a page without parameters", "/about", LINKS.about],
    ["a page with parameters", "/posts/first", LINKS.post],
    ["an address of the server's", "/old", ADDRESSES["/old"]],
  ])(
    "asks the server once for a full load of %s",
    { timeout: 120_000 },
    async (_, address, expected) => {
      const asked: Array<string> = [];
      const front = await changed(origin, (url, page) => {
        if (!url.startsWith("/_next/")) asked.push(url);
        return { page };
      });
      try {
        await open(
          async (host) => {
            await delay(500);
            asked.length = 0;
            host.evaluate(`location.href = ${JSON.stringify(address)}`);
            await shows((code) => host.evaluate(code), expected);
            await delay(500);
            expect(asked.filter((url) => url === address)).toEqual([address]);
          },
          { from: front.origin },
        );
      } finally {
        front.close();
      }
    },
  );

  it("goes to a page without loading the app again, though the server was deployed since", async () => {
    const front = await changed(origin, (_, page) => ({
      page,
      headers: { "x-nextjs-deployment-id": "newer" },
    }));
    try {
      await open(
        async (host) => {
          host.evaluate("globalThis.isFirst = true");
          host.evaluate(tap(".about"));
          await shows((code) => host.evaluate(code), LINKS.about);
          expect(host.evaluate("globalThis.isFirst")).toBe(true);
        },
        { from: front.origin },
      );
    } finally {
      front.close();
    }
  }, 120_000);

  it("doesn't go back to the launch's answer once the router has newer data", async () => {
    const late = Promise.withResolvers<null>();
    const answered = Promise.withResolvers<null>();
    const front = await changed(origin, async (url, page) => {
      if (url.startsWith("/_next/data/"))
        return { page: page.replaceAll("Item 1", "Grace's item") };
      if (url !== "/") return { page };
      await late.promise;
      setTimeout(answered.resolve, 500, null);
      return { page: page.replaceAll("Item 1", "Ada's item") };
    });
    try {
      await open(
        async (host) => {
          await showsItem(host, "Grace's item");
          late.resolve(null);
          await answered.promise;
          expect(host.evaluate(text("li"))).toBe("Grace's item");
        },
        { from: front.origin },
      );
    } finally {
      front.close();
    }
  }, 120_000);

  it("shows the launch's answer when the router's own request fails after it", async () => {
    const front = await changed(origin, async (url, page) => {
      if (!url.startsWith("/_next/data/"))
        return { page: page.replaceAll("Item 1", "Item 9") };
      await delay(500);
      return { status: 500, page: "{}" };
    });
    try {
      await open(
        async (host) => {
          await showsItem(host, "Item 9");
          await delay(1000);
          expect(host.evaluate(text("li"))).toBe("Item 9");
        },
        { from: front.origin },
      );
    } finally {
      front.close();
    }
  }, 120_000);

  it("doesn't show a signed-in user's page after they sign out", async () => {
    let user: string | null = "Ada";
    const front = await changed(origin, (url, page) => {
      if (user == null && url.startsWith("/_next/data/"))
        return { status: 500, page: "{}" };
      const message = user == null ? "Signed out" : `For ${user}`;
      return { page: page.replaceAll("From the server", () => message) };
    });
    try {
      await open(
        async (host) => {
          host.evaluate('location.href = "/about"');
          await shows((code) => host.evaluate(code), aboutScreen("For Ada"));
          user = null;
          host.evaluate('void next.router.replace("/about")');
          await shows((code) => host.evaluate(code), aboutScreen("Signed out"));
          user = "Grace";
          host.evaluate('void next.router.replace("/about")');
          await shows((code) => host.evaluate(code), aboutScreen("For Grace"));
        },
        { from: front.origin },
      );
    } finally {
      front.close();
    }
  }, 120_000);

  it.for(Object.entries(LINKS))(
    "follows a link to %s as Chromium does",
    { timeout: 120_000 },
    async ([name, expected]) => {
      await open(async (host) => {
        host.evaluate(tap(`.${name}`));
        await shows((code) => host.evaluate(code), expected);
      });
      const browser = await chromium.connect(inject("chromium"));
      try {
        const page = await browser.newPage(inject("phone").context);
        await page.goto(origin);
        await page.waitForFunction("window.__NEXT_HYDRATED === true");
        await page.evaluate(tap(`.${name}`));
        await shows(async (code) => page.evaluate(code), expected);
      } finally {
        await browser.close();
      }
    },
  );

  it.for(Object.entries(ADDRESSES))(
    "opens %s as Chromium does",
    { timeout: 120_000 },
    async ([address, expected]) => {
      await open(async (host) => {
        host.evaluate(`location.href = ${JSON.stringify(address)}`);
        await shows((code) => host.evaluate(code), expected);
      });
      const browser = await chromium.connect(inject("chromium"));
      try {
        const page = await browser.newPage(inject("phone").context);
        await page.goto(new URL(address, origin).href);
        await shows(async (code) => page.evaluate(code), expected);
      } finally {
        await browser.close();
      }
    },
  );
});

async function withCopy(
  base: string,
  prepare: (app: string) => void,
  use: (app: string, folder: string) => Promise<void>,
): Promise<void> {
  const scratch = fileURLToPath(new URL("../.scratch", import.meta.url));
  mkdirSync(scratch, { recursive: true });
  const folder = mkdtempSync(path.join(scratch, "next-copy-"));
  const app = path.join(folder, "app");
  try {
    copyApp(path.join(path.dirname(root), base), app);
    prepare(app);
    await use(app, folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function openCopy(
  base: string,
  prepare: (app: string) => void,
  run: (host: HeadlessHost) => Promise<void>,
  change: ((path: string, page: string) => Answer) | null = null,
): Promise<void> {
  await withCopy(base, prepare, async (app, folder) => {
    const closing: Array<() => unknown> = [];
    try {
      const bundler = new URL("../fixtures/vm/bundle.ts", import.meta.url);
      const args = [fileURLToPath(bundler), app, path.join(folder, "build")];
      await promisify(execFile)(process.execPath, args, { cwd: app, env });
      const { child, started } = webServer(app, ["start", "--port", "0"], {
        script: path.join(app, "node_modules/vinext/dist/cli.js"),
      });
      closing.push(async () => stop(child));
      const address = await started;
      const server = address.replace("0.0.0.0", "localhost");
      const front = change == null ? null : await changed(server, change);
      closing.push(() => {
        front?.close();
      });
      const host = new HeadlessHost(front?.origin ?? server, {
        script: path.join(folder, "build/native/main.js"),
      });
      closing.push(() => {
        host.close();
      });
      await host.start();
      await run(host);
    } finally {
      for (const close of closing) await close();
    }
  });
}

function addPagesRouter(app: string): void {
  rmSync(path.join(app, "app/page.tsx"));
  for (const file of [
    "pages/index.tsx",
    "pages/_app.tsx",
    "components",
    "styles.css",
  ])
    cpSync(path.join(root, file), path.join(app, file), { recursive: true });
  appendFileSync(
    path.join(app, "pages/_app.tsx"),
    'App.getInitialProps = async () => ({ user: "Ada" });',
  );
  const files = Object.entries({ ...INTERNAL_IMPORTS, ...PACKAGES });
  for (const [file, code] of files) {
    mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    writeFileSync(path.join(app, file), code.trimStart());
  }
}

it("goes between the pages of both routers in one app, and runs code that imports Next.js's own files", async () => {
  await openCopy("next", addPagesRouter, async (host) => {
    const opens = async (router: string, title: string): Promise<void> =>
      vi.waitFor(() => {
        expect(
          host.evaluate(
            `[document.querySelector(".app") == null ? "app" : "pages", ${text("h1")}].join(" ")`,
          ),
        ).toBe(`${router} ${title}`);
      }, SETTLE);
    await opens("pages", "Next.js");
    expect(host.evaluate("__NEXT_DATA__.props.user")).toBe("Ada");
    await walkRoutes(
      "Next.js",
      (code) => host.evaluate(code),
      (selector) => host.evaluate(tap(selector)),
    );
    host.evaluate(tap(".about"));
    await opens("app", "About");
    host.evaluate(tap(".home"));
    await opens("pages", "Next.js");
    host.evaluate('location.href = "/inside"');
    await opens("pages", "/inside");
    host.evaluate(tap(".home"));
    await opens("pages", "Next.js");
    host.evaluate('location.href = "/packaged"');
    await opens("pages", "/packaged true");
    host.evaluate('location.href = "/within"');
    await opens("app", "/within 0");
  });
}, 300_000);

it("runs code that imports Next.js's own files in development", async () => {
  const pages = {
    "/inside": "/inside",
    "/packaged": "/packaged true",
    "/within": "/within 0",
  };
  await withCopy("next", addPagesRouter, async (app) =>
    inDevelopment(app, async (run) => {
      for (const [address, title] of Object.entries(pages)) {
        await run(
          `void setTimeout(() => { location.href = ${JSON.stringify(address)}; })`,
        );
        await vi.waitFor(async () => {
          expect(await run(text("h1"))).toBe(title);
        }, SETTLE);
      }
    }),
  );
}, 300_000);

it("shows the signed-in user's data where the first address redirects", async () => {
  await openCopy(
    "next-pages",
    (app) => {
      cpSync(
        path.join(app, "pages/about.tsx"),
        path.join(app, "pages/home.tsx"),
      );
      writeFileSync(
        path.join(app, "pages/index.tsx"),
        `export const getServerSideProps = async () => ({ redirect: { destination: "/home", permanent: false } });
export default function Index() {
  return null;
}`,
      );
    },
    async (host) => {
      await shows(
        (code) => host.evaluate(code),
        "/home | About | For Ada | en /home",
      );
    },
    (_, page) => ({ page: page.replaceAll("From the server", "For Ada") }),
  );
}, 300_000);

testOnVm("frameworks/next-pages");

testRedirects("next-pages", "Next.js", false, (app) =>
  webServer(app, ["start", "--port", "0"], {
    script: path.join(app, "node_modules/vinext/dist/cli.js"),
  }),
);
