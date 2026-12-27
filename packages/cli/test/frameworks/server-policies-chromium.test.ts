import type { OutgoingHttpHeaders } from "node:http";
import { HeadlessHost } from "@nativium/core/internal/dev";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { env } from "node:process";
import { chromium } from "playwright-core";
import { expect, inject, it, vi } from "vitest";
import { prerender } from "#prerender";
import { inFrontOf, passOn } from "./front.ts";
import { SETTLE, stop, text } from "./harness.ts";
import { serveWebBuild } from "./web-builds.ts";

type Run = (code: string) => Promise<unknown>;
type Routes = Awaited<ReturnType<typeof prerender>>;
type Served = {
  origin: string;
  main: string;
  out: string;
  record: (appOrigin?: string) => Promise<Routes>;
  install: (routes: Routes) => void;
  close: () => void;
};
type Sent = {
  page: string;
  data: string;
  meta: string;
  isHomeClosed: boolean;
  asked: Array<string>;
};

const APPS = [
  "astro",
  "next",
  "next-pages",
  "nuxt",
  "react-router",
  "sveltekit",
  "tanstack-start",
];
const RECORDED = /^"use strict";globalThis\.__nativium_routes = .*\n/mu;
const ENFORCED = "content-security-policy";
const REPORTED = "content-security-policy-report-only";
const CASES: Array<[header: string, policy: string]> = [
  [ENFORCED, "script-src 'none'"],
  [ENFORCED, "script-src 'nonce-NONCE'"],
  [REPORTED, "script-src 'none'"],
  [ENFORCED, "connect-src 'none'"],
  [
    ENFORCED,
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'",
  ],
];
const LATER = "script-src-attr 'none'";
const TITLES: Record<string, string> = {
  next: "Next.js",
  "react-router": "React Router",
  sveltekit: "SvelteKit",
};
const PROBE = `(() => {
  globalThis.ran = [];
  addEventListener("securitypolicyviolation", ({ effectiveDirective, disposition }) => {
    if (effectiveDirective.startsWith("script-src"))
      ran.push([effectiveDirective, disposition].join(" "));
  });
  document.body.insertAdjacentHTML("beforeend", '<button class="probe" onclick="ran.push(1)"></button>');
  document.querySelector(".probe").click();
  const script = document.createElement("script");
  script.textContent = "ran.push(2)";
  document.body.append(script);
})()`;
const HELD = `(() => {
  globalThis.held = [];
  addEventListener("securitypolicyviolation", ({ originalPolicy }) => {
    held.push(originalPolicy);
  });
  document.body.insertAdjacentHTML("beforeend", '<button class="probe" onclick=""></button>');
  document.querySelector(".probe").click();
})()`;

const picked = env.NATIVIUM_WALK ?? "sveltekit";

async function pause(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 200));
}

async function shows(run: Run, heading: string): Promise<void> {
  await vi.waitFor(async () => {
    expect(await run(text("h1"))).toBe(heading);
  }, SETTLE);
}

async function probe(run: Run, heading: string): Promise<unknown> {
  await shows(run, heading);
  await run(PROBE);
  await pause();
  return run("ran.toSorted().join()");
}

function inApp(host: HeadlessHost): Run {
  return async (code) => {
    try {
      return host.evaluate(code);
    } catch {
      return null;
    }
  };
}

async function served(
  name: string,
  added: (isPage: boolean) => OutgoingHttpHeaders,
  run: (app: Served) => Promise<void>,
  answered: Parameters<typeof inFrontOf>[1] = () => false,
  metaOf = () => "",
): Promise<void> {
  const { build, child, origin } = await serveWebBuild(name);
  const out = mkdtempSync(path.join(tmpdir(), "nativium-policies-"));
  const main = path.join(out, "main.js");
  cpSync(path.join(build, "native"), out, { recursive: true });
  const bundle = readFileSync(main, "utf8").replace(RECORDED, "");
  const front = await inFrontOf(origin, (key, request, response) => {
    if (!answered(key, request, response))
      passOn(request, response, origin, {
        added: (type) => added(type.includes("html")),
        meta: metaOf(),
      });
    return true;
  });
  try {
    await run({
      origin: front.origin,
      main,
      out,
      close: () => {
        front.close();
      },
      record: async (appOrigin) => {
        writeFileSync(main, bundle);
        return prerender(
          { root: out, outDir: out, hooks: undefined },
          async () => ({ url: front.origin, close: async () => {} }),
          appOrigin,
        );
      },
      install(routes) {
        writeFileSync(
          main,
          `globalThis.__nativium_routes = ${JSON.stringify(routes)};\n${bundle}`,
        );
      },
    });
  } finally {
    front.close();
    await stop(child);
    rmSync(out, { recursive: true, force: true });
  }
}

it.for(picked === "all" ? APPS : [picked])(
  "holds a page of frameworks/%s to the policy its server sends, as Chromium does",
  { timeout: 600_000 },
  async (name) => {
    const sent = { header: "", policy: "", count: 0 };
    const added = (isPage: boolean): OutgoingHttpHeaders => {
      if (!isPage) return {};
      sent.count += 1;
      const nonce = `${String(sent.count).padStart(4, "0")}${"n".repeat(18)}`;
      return { [sent.header]: sent.policy.replace("NONCE", () => nonce) };
    };
    const browser = await chromium.connect(inject("chromium"));
    try {
      await served(name, added, async ({ origin, main, record, install }) => {
        for (const [header, policy] of CASES) {
          Object.assign(sent, { header, policy });
          install(await record());
          const host = new HeadlessHost(origin, { script: main });
          const app = inApp(host);
          const context = await browser.newContext(inject("phone").context);
          const page = await context.newPage();
          const web: Run = async (code) => {
            try {
              return await page.evaluate(code);
            } catch {
              return null;
            }
          };
          try {
            await host.start();
            await page.goto(origin);
            const title = String(await web(text("h1")));
            expect(
              await probe(app, title),
              `${header}: ${policy}, at the start`,
            ).toBe(await probe(web, title));
            Object.assign(sent, { header: ENFORCED, policy: LATER });
            await Promise.all(
              [app, web].map(async (run) => run('location.href = "/unknown"')),
            );
            expect(
              await probe(app, "Not found"),
              `after ${header}: ${policy}`,
            ).toBe(await probe(web, "Not found"));
          } finally {
            host.close();
            await context.close();
          }
        }
      });
    } finally {
      await browser.close();
    }
  },
);

async function starting(
  name: string,
  run: (
    app: Served & {
      sent: Sent;
      cache: string;
      held: (isDone?: () => boolean) => Promise<string>;
    },
  ) => Promise<void>,
): Promise<void> {
  const sent: Sent = {
    page: "",
    data: "",
    meta: "",
    isHomeClosed: false,
    asked: [],
  };
  await served(
    name,
    (isPage) => {
      const policy = isPage ? sent.page : sent.data;
      return policy === "" ? {} : { [ENFORCED]: policy };
    },
    async (app) => {
      const cache = path.join(app.out, "cache.db");
      await run({
        ...app,
        sent,
        cache,
        async held(isDone = () => true) {
          const host = new HeadlessHost(app.origin, {
            script: app.main,
            cache,
          });
          const inside = inApp(host);
          try {
            await host.start();
            await shows(inside, TITLES[name] ?? "");
            await inside(HELD);
            await vi.waitFor(() => {
              expect(isDone()).toBe(true);
            }, SETTLE);
            await pause();
            return String(await inside("held.join()"));
          } finally {
            host.close();
          }
        },
      });
    },
    (key, request, response) => {
      const url = key.slice("GET ".length);
      const isPage = request.headers["sec-fetch-dest"] === "document";
      sent.asked.push(`${isPage ? "page" : "data"} ${url}`);
      const { pathname } = new URL(url, "http://localhost");
      if (!sent.isHomeClosed || !["/", "/__data.json"].includes(pathname))
        return false;
      if (pathname === "/") {
        response.writeHead(307, { location: "/about" });
        response.end();
        return true;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"type":"redirect","location":"/about"}');
      return true;
    },
    () =>
      sent.meta === ""
        ? ""
        : `<meta http-equiv="Content-Security-Policy" content="${sent.meta}">`,
  );
}

it.for(["react-router", "sveltekit"])(
  "keeps the policy of a page's data for the next start of frameworks/%s, with a new nonce each time",
  { timeout: 600_000 },
  async (name) => {
    const nonce = "n".repeat(22);
    const own = `script-src 'nonce-${nonce}'`;
    await starting(name, async ({ sent, cache, record, install, held }) => {
      Object.assign(sent, { page: own, data: own });
      const routes = await record();
      expect(routes.policies?.data).toMatchObject({ isSameAsPage: true });
      expect(JSON.stringify(routes.policies)).not.toContain(nonce);
      install(routes);
      const starts = [await held(), await held()];
      for (const policy of starts) {
        expect(policy).toMatch(/^script-src 'nonce-[\w+/]{24}'$/u);
        expect(policy).not.toContain(nonce);
      }
      expect(starts[0]).not.toBe(starts[1]);

      Object.assign(sent, { page: LATER, data: LATER });
      expect(await held()).toMatch(/^script-src 'nonce-/u);
      expect(await held()).toBe(LATER);
      Object.assign(sent, { page: "", data: "" });
      expect(await held()).toBe(LATER);
      expect(await held()).toBe("");

      rmSync(cache, { force: true });
      install({ id: routes.id, responses: {} });
      const closed = `connect-src 'none'; ${LATER}`;
      Object.assign(sent, { page: closed, data: closed });
      expect([await held(), await held()]).toEqual([closed, closed]);

      rmSync(cache, { force: true });
      Object.assign(sent, { page: "", data: "default-src 'none'" });
      install(await record());
      expect([await held(), await held()]).toEqual(["", ""]);
    });
  },
);

it.for(["react-router", "sveltekit"])(
  "asks once a start for a policy that frameworks/%s sends only with its HTML, and holds the next start to it",
  { timeout: 600_000 },
  async (name) => {
    await starting(
      name,
      async ({ sent, cache, record, install, held, close }) => {
        const pages = (): number =>
          sent.asked.filter((asked) => asked === "page /").length;
        const first = `${LATER}; img-src 'self'`;
        sent.page = first;
        install(await record());
        sent.asked = [];
        sent.page = LATER;
        expect(await held(() => pages() === 1)).toBe(first);
        expect(await held(() => pages() === 2)).toBe(LATER);
        expect(pages()).toBe(2);
        sent.page = "";
        expect(await held(() => pages() === 3)).toBe(LATER);
        expect(await held(() => pages() === 4)).toBe("");
        sent.page = first;
        expect(await held(() => pages() === 5)).toBe("");
        close();
        expect([await held(), await held()]).toEqual([first, first]);
        rmSync(cache, { force: true });
      },
    );
  },
);

it.for(["next", "sveltekit"])(
  "gives the nonce in a meta tag of frameworks/%s a new value at each start",
  { timeout: 600_000 },
  async (name) => {
    await starting(name, async ({ sent, record, install, held }) => {
      sent.meta = `script-src 'nonce-${"n".repeat(22)}'`;
      install(await record());
      const starts = [await held(), await held()];
      for (const policy of starts)
        expect(policy).toMatch(/^script-src 'nonce-[\w+/]{24}'$/u);
      expect(starts[0]).not.toBe(starts[1]);
    });
  },
);

it("records the app's origin in place of the build server's", async () => {
  await starting("sveltekit", async ({ sent, origin, record }) => {
    const { host } = new URL(origin);
    const other = `${origin}0`;
    sent.page = `connect-src ${origin} ws://${host}/live ${host} ${other}`;
    sent.data = sent.page;
    const { policies, responses } = await record("https://app.example");
    const own = `connect-src https://app.example wss://app.example/live app.example ${other}`;
    expect(policies?.data?.policies.map(({ text }) => text)).toEqual([own]);
    expect(policies?.pages[0]?.policies.map(({ text }) => text)).toEqual([own]);
    const recorded = Object.values(responses).flatMap(({ headers }) =>
      headers.filter(([name]) => name === ENFORCED),
    );
    expect(new Set(recorded.map(([, value]) => value))).toEqual(new Set([own]));
  });
}, 600_000);

it.for(["next", "sveltekit"])(
  "compares the data of frameworks/%s with the first page that answers, when its home redirects at the build",
  { timeout: 600_000 },
  async (name) => {
    await starting(name, async ({ sent, record }) => {
      Object.assign(sent, { page: LATER, data: LATER, isHomeClosed: true });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const { policies } = await record();
        expect(policies?.data).toMatchObject({
          isSameAsPage: true,
          policies: [{ text: LATER }],
        });
      } finally {
        warn.mockRestore();
      }
    });
  },
);
