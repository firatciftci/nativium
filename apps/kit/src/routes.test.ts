import type { Op } from "@nativium/core/internal/dev";
import type { ServerResponse } from "node:http";
import type { Page } from "playwright-core";
import type { ViteDevServer } from "vite";
import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import process from "node:process";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { appCopy } from "#test/copy.ts";
import { holdWatchdog } from "#test/watchdog.ts";

type Tree = { tag: string; text?: string; children?: Array<Tree> };
type Location = { url: string };

const root = appCopy("routes");
const STARTUP = 180_000;
const requests: Array<string> = [];
const network = { isOffline: false };
const gate: {
  current: { path: string; isWhole: boolean; until: Promise<void> } | null;
} = { current: null };

function hold(response: ServerResponse, held: Promise<void>): void {
  type Call = (...args: Array<unknown>) => unknown;
  const write = response.write.bind(response) as Call;
  const end = response.end.bind(response) as Call;
  let isFirst = true;
  response.write = ((...args: Array<unknown>) => {
    if (isFirst) {
      isFirst = false;
      return write(...args) !== false;
    }
    void held.then(() => write(...args));
    return true;
  }) as typeof response.write;
  response.end = ((...args: Array<unknown>) => {
    void held.then(() => end(...args));
    return response;
  }) as typeof response.end;
}

function textOf(tree: Tree): string {
  return [
    tree.text ?? "",
    ...(tree.children ?? []).map((child) => textOf(child)),
  ]
    .filter((text) => text !== "")
    .join(" ");
}

async function serve(): Promise<ViteDevServer> {
  const server = await createServer({
    root,
    mode: "development",
    logLevel: "silent",
    server: { port: 0 },
    plugins: [
      {
        name: "requests",
        configureServer(dev) {
          dev.middlewares.use((request, response, next) => {
            const purpose = request.headers["sec-purpose"];
            const tags = request.headers["sec-speculation-tags"];
            requests.push(
              [request.url ?? "", purpose, tags]
                .filter((part) => part != null)
                .join(" "),
            );
            if (network.isOffline && request.url?.includes("__data.json")) {
              request.socket.destroy();
              return;
            }
            const held = gate.current;
            if (held == null || request.url?.startsWith(held.path) !== true)
              next();
            else if (held.isWhole) void held.until.then(next);
            else {
              hold(response, held.until);
              next();
            }
          });
        },
      },
    ],
  });
  await server.listen();
  return server;
}

const cwd = process.cwd();
process.chdir(root);
const server = await serve();
const url = server.resolvedUrls?.local[0] ?? "";
const controller = await Controller.connect(url);
const device = new HeadlessHost(url);

async function drive(op: Op, args: Array<string> = []): Promise<unknown> {
  return controller.drive(op, args, "headless");
}

async function text(selector: string): Promise<string> {
  return textOf((await drive("tree", [selector])) as Tree);
}

async function until(
  isReady: () => Promise<boolean>,
  wait = 25_000,
): Promise<void> {
  const deadline = Date.now() + wait;
  while (Date.now() < deadline) {
    try {
      if (await isReady()) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out");
}

async function shows(
  selector: string,
  expected: string,
  wait?: number,
): Promise<void> {
  await until(async () => (await text(selector)) === expected, wait);
}

async function holding(
  path: string,
  isWhole: boolean,
  run: () => Promise<void>,
): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  gate.current = { path, isWhole, until: promise };
  try {
    await run();
  } finally {
    gate.current = null;
    resolve();
  }
}

async function path(): Promise<string> {
  const { pathname, search } = new URL(((await drive("url")) as Location).url);
  return pathname + search;
}

async function goto(target: string): Promise<void> {
  await drive("goto", [target]);
  await until(async () => (await path()) === target);
}

async function reload(): Promise<void> {
  await drive("eval", [
    "globalThis.reloading = true; setTimeout(() => location.reload(), 0)",
  ]);
  await until(
    async () =>
      (await drive("eval", [
        'document.readyState === "complete" && globalThis.reloading !== true',
      ])) === true,
  );
}

function count(fragment: string): number {
  return requests.filter((request) => request.includes(fragment)).length;
}

async function touchSlowLink(type: string): Promise<void> {
  await drive("eval", [
    `(() => { const selector = "a[href='/slow']"; const box = document.querySelector(selector).getBoundingClientRect(); const [id] = __nativium.query(0, selector); return __nativium.dispatch(id, ${JSON.stringify(type)}, box.x + 2, box.y + 2); })()`,
  ]);
}

const RECORD = `(() => {
  sessionStorage.removeItem("navlog");
  globalThis.startActivation = navigation.activation;
  if (globalThis.navRecorder === true) return true;
  globalThis.navRecorder = true;
  const path = (url) => (url == null ? null : new URL(url).pathname + new URL(url).search);
  const save = (entry) => {
    const log = JSON.parse(sessionStorage.getItem("navlog") ?? "[]");
    log.push(entry);
    sessionStorage.setItem("navlog", JSON.stringify(log));
  };
  for (const type of ["navigate", "navigatesuccess", "navigateerror", "currententrychange"])
    navigation.addEventListener(type, (event) => save(
      type === "navigate"
        ? [type, event.navigationType, path(event.destination.url), event.canIntercept, event.userInitiated, event.hashChange, event.cancelable, event.formData == null ? null : [...event.formData].join(), event.sourceElement?.localName ?? null]
        : type === "currententrychange"
          ? [type, event.navigationType, path(event.from.url), path(navigation.currentEntry.url)]
          : [type],
    ));
  return true;
})()`;
const READY = `document.readyState === "complete" && document.querySelector("main") != null && history.state?.["sveltekit:metadata"] != null`;
const RELOADED = `navigation.activation !== globalThis.startActivation && ${READY}`;
const COLLECT = `JSON.stringify([JSON.parse(sessionStorage.getItem("navlog") ?? "[]"), new URL(navigation.currentEntry.url).pathname, navigation.canGoBack, navigation.activation === globalThis.startActivation ? null : navigation.activation.navigationType])`;

type Step = {
  tap?: string;
  type?: [string, string];
  back?: true;
  forward?: true;
  reach: string;
  loads?: true;
};
type Scenario = { start: string; steps: Array<Step> };

const SCENARIOS: Array<Scenario> = [
  {
    start: "/",
    steps: [
      { tap: "text=About", reach: "/about" },
      { tap: "text=Stream", reach: "/stream" },
      { back: true, reach: "/about" },
      { forward: true, reach: "/stream" },
    ],
  },
  { start: "/reload", steps: [{ tap: ".goto", reach: "/about" }] },
  { start: "/form/clear", steps: [{ tap: ".clear", reach: "/form?cleared" }] },
  {
    start: "/form",
    steps: [
      { type: ["input[name=name]", "Lin"], reach: "/form" },
      { tap: ".add", reach: "/form" },
    ],
  },
  {
    start: "/plain",
    steps: [
      { type: ["input[name=name]", "Kay"], reach: "/plain" },
      { tap: ".add", reach: "/plain?/add", loads: true },
    ],
  },
  { start: "/plain", steps: [{ tap: ".leave", reach: "/about", loads: true }] },
];

async function settled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 400));
}

async function inChromium(page: Page, scenario: Scenario): Promise<unknown> {
  await page.goto(new URL(scenario.start, url).href);
  await page.waitForFunction(READY);
  await settled();
  await page.evaluate(RECORD);
  for (const step of scenario.steps) {
    if (step.tap != null) await page.click(step.tap);
    if (step.type != null) await page.fill(...step.type);
    if (step.back === true) await page.goBack({ waitUntil: "commit" });
    if (step.forward === true) await page.evaluate("history.forward()");
    await page.waitForFunction(
      `location.pathname + location.search === ${JSON.stringify(step.reach)}`,
    );
    if (step.loads === true) await page.waitForFunction(RELOADED);
    await settled();
  }
  return JSON.parse(String(await page.evaluate(COLLECT)));
}

async function isTrue(expression: string): Promise<boolean> {
  return (await drive("eval", [expression])) === true;
}

async function onHeadless(scenario: Scenario): Promise<unknown> {
  await until(async () =>
    isTrue(`globalThis.__nativium_router != null && ${READY}`),
  );
  await goto(scenario.start);
  await until(async () => isTrue(READY));
  await settled();
  await drive("eval", [RECORD]);
  for (const step of scenario.steps) {
    if (step.tap != null) await drive("tap", [step.tap]);
    if (step.type != null) await drive("type", step.type);
    if (step.back === true) await drive("back");
    if (step.forward === true) await drive("eval", ["history.forward()"]);
    await until(async () => (await path()) === step.reach);
    if (step.loads === true) await until(async () => isTrue(RELOADED));
    await settled();
  }
  return JSON.parse(String(await drive("eval", [COLLECT])));
}

async function clearNames(): Promise<void> {
  await goto("/form/clear");
  await drive("tap", [".clear"]);
  await until(async () => (await path()) === "/form?cleared");
  await shows(".names", "");
}

beforeAll(async () => {
  holdWatchdog(STARTUP);
  await device.start();
  await shows("main h1", "Items", STARTUP - 30_000);
}, STARTUP);

afterAll(async () => {
  device.close();
  controller.close();
  await server.close();
  process.chdir(cwd);
});

describe("the kit app on the headless host", { timeout: 30_000 }, () => {
  it("matches params and falls back to the root error page", async () => {
    await goto("/items/7");
    expect(await text("main")).toBe("Item 7 number 7 7");
    expect(await text(".route")).toBe("/items/[id=integer]");
    await drive("goto", ["/items/abc"]);
    await shows("main h1", "Error 404");
    expect(await text(".code")).toBe("client");
    expect(await path()).toBe("/items/abc");
  }, 15_000);

  it("shows the root error page when a full load lands on an unknown path", async () => {
    await goto("/items/7");
    await drive("eval", [
      'setTimeout(() => { location.href = "/nowhere"; }, 0)',
    ]);
    await until(async () => (await path()) === "/nowhere");
    await shows("main h1", "Error 404");
    await reload();
    await shows("main h1", "Error 404");
  });

  it("streams promises from server loads", async () => {
    await holding("/stream/__data.json", false, async () => {
      await goto("/stream");
      await shows("main", "Ready Waiting");
    });
    await shows(".later", "Streamed");
  });

  it("renders nested error pages with the handleError results", async () => {
    await goto("/nested/teapot");
    expect(await text("main")).toBe("Nested error 418 I am a teapot client");
    await goto("/nested/crash");
    expect(await text("main")).toBe(
      "Nested error 500 The server load failed server",
    );
    expect(await text(".status")).toBe("500");
    await goto("/nested/client-crash");
    expect(await text("main")).toBe(
      "Nested error 500 The universal load failed client",
    );
  });

  it("runs enhanced form actions", async () => {
    await clearNames();
    await goto("/form");
    await drive("type", ["input[name=name]", "Ada"]);
    await drive("tap", [".add"]);
    await shows(".names", "Ada");
    expect(await text(".added")).toBe("Ada");
    await drive("tap", [".add"]);
    await shows(".missing", "A name is required");
    await clearNames();
  });

  it("runs form actions without use:enhance", async () => {
    await goto("/plain");
    const before = await text(".names");
    await drive("type", ["input[name=name]", "Grace"]);
    await drive("tap", [".add"]);
    await shows(".added", "Grace");
    expect(await text(".names")).toBe(
      before === "" ? "Grace" : `${before} Grace`,
    );
    expect(await text(".status")).toBe("200");
    expect(await path()).toBe("/plain?/add");
    expect(await drive("eval", ["history.length"])).toBeGreaterThan(1);
    await drive("tap", [".add"]);
    await shows(".missing", "A name is required");
    expect(await text(".status")).toBe("400");
    await drive("tap", [".break"]);
    await shows("main h1", "Error 418");
    expect(await text(".message")).toBe("The action failed");
    await goto("/plain");
    await drive("tap", [".leave"]);
    await until(async () => (await path()) === "/about");
    await drive("back");
    await until(async () => (await path()) === "/plain");
  });

  it("reruns loads on invalidate and navigates with goto", async () => {
    await goto("/reload");
    const loads = Number(await text(".loads"));
    const fetched = Number(await text(".count"));
    await drive("tap", [".url"]);
    await shows(".count", String(fetched + 1));
    expect(await text(".loads")).toBe(String(loads));
    await drive("tap", [".dependency"]);
    await shows(".loads", String(loads + 1));
    await drive("tap", [".all"]);
    await shows(".loads", String(loads + 2));
    await shows(".count", String(fetched + 3));
    await drive("tap", [".goto"]);
    await until(async () => (await path()) === "/about");
  });

  it("reports navigating while a load is pending", async () => {
    await goto("/preload");
    await drive("tap", ["text=Slow"]);
    await shows(".navigating", "/slow");
    await shows(".route", "/slow");
    expect(await text(".navigating")).toBe("");
    expect(await text(".journal")).toMatch(/navigating \/slow link \/slow$/);
  });

  it("restores snapshots on back navigation", async () => {
    await goto("/snapshot");
    await drive("type", ["input", "Hello"]);
    await goto("/about");
    await drive("back");
    await shows(".note", "Hello");
  });

  it("cancels navigation from beforeNavigate", async () => {
    await goto("/guard");
    await drive("tap", ["input"]);
    await drive("tap", ["text=About"]);
    await shows(".journal li:last-child", "canceled /about");
    expect(await path()).toBe("/guard");
    await drive("tap", ["input"]);
    await drive("tap", ["text=About"]);
    await until(async () => (await path()) === "/about");
  });

  it("restores scroll positions on back and forward", async () => {
    await goto("/long");
    await drive("scroll", ["html", "0", "600"]);
    await goto("/about");
    expect(await drive("eval", ["scrollY"])).toBe(0);
    await drive("back");
    await until(async () => (await drive("eval", ["scrollY"])) === 600);
    await drive("eval", ["history.forward()"]);
    await until(async () => (await path()) === "/about");
    await until(async () => (await drive("eval", ["scrollY"])) === 0);
    await drive("back");
    await until(async () => (await drive("eval", ["scrollY"])) === 600);
  });

  it("keeps scroll positions and snapshots across full-page navigations and reloads", async () => {
    await goto("/long");
    await drive("scroll", ["html", "0", "600"]);
    const length = Number(await drive("eval", ["history.length"]));
    await drive("eval", ['setTimeout(() => { location.href = "/about"; }, 0)']);
    await until(async () => (await path()) === "/about");
    expect(await drive("eval", ["history.length"])).toBe(length + 1);
    await drive("eval", ["setTimeout(() => history.back(), 0)"]);
    await until(async () => (await path()) === "/long");
    await until(async () => (await drive("eval", ["scrollY"])) === 600);
    expect(await drive("eval", ["history.length"])).toBe(length + 1);
    expect(await drive("eval", ["history.scrollRestoration"])).toBe("manual");
    await goto("/snapshot");
    await drive("type", ["input", "Hello"]);
    await reload();
    await shows(".note", "Hello");
    expect(await drive("eval", ["sessionStorage.length"])).toBe(
      await drive("eval", ["Object.keys(sessionStorage).length"]),
    );
    expect(
      await drive("eval", [
        'Object.keys(sessionStorage).some((key) => key.startsWith("nativium:"))',
      ]),
    ).toBe(false);
  });

  it("prefetches speculation rule candidates and serves the next full load from them", async () => {
    await goto("/about");
    expect(
      await drive("eval", ['HTMLScriptElement.supports("speculationrules")']),
    ).toBe(true);
    const plain = count("/plain/__data.json");
    await drive("eval", [
      `(() => { const script = document.createElement("script"); script.type = "speculationrules"; script.textContent = JSON.stringify({ prefetch: [{ urls: ["/plain", "https://example.com/"] }], prerender: [{ urls: ["/stream"] }] }); document.body.append(script); })()`,
    ]);
    await until(async () => count("/plain/__data.json prefetch") === 1);
    expect(count("prefetch null")).toBeGreaterThan(0);
    await drive("eval", ['setTimeout(() => { location.href = "/plain"; }, 0)']);
    await until(async () => (await path()) === "/plain");
    await shows("button.add", "Add");
    expect(count("/plain/__data.json")).toBe(plain + 1);
    expect(count("/stream/__data.json prefetch")).toBe(0);
    await drive("eval", [
      `(() => { const link = document.createElement("a"); link.href = "/form"; link.className = "spec"; link.textContent = "Form"; link.dataset.sveltekitPreloadData = "off"; const script = document.createElement("script"); script.type = "speculationrules"; script.textContent = JSON.stringify({ prefetch: [{ where: { selector_matches: ".spec" } }] }); document.body.append(link, script); })()`,
    ]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(count("/form/__data.json prefetch")).toBe(0);
    await drive("eval", [
      `(() => { const box = document.querySelector(".spec").getBoundingClientRect(); const [id] = __nativium.query(0, ".spec"); return __nativium.dispatch(id, "pointerdown", box.x + 2, box.y + 2); })()`,
    ]);
    await until(async () => count("/form/__data.json prefetch") === 1);
  });

  it("prerenders a same-app page in a second engine and activates it on navigation", async () => {
    await goto("/about");
    const before = count("/plain/__data.json");
    await drive("eval", [
      `(() => { const script = document.createElement("script"); script.type = "speculationrules"; script.textContent = JSON.stringify({ prerender: [{ urls: ["/plain"] }] }); document.body.append(script); })()`,
    ]);
    await until(async () => count("/plain/__data.json") === before + 1);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await drive("eval", ["document.prerendering"])).toBe(false);
    await drive("eval", ['setTimeout(() => { location.href = "/plain"; }, 0)']);
    await until(async () => (await path()) === "/plain");
    await shows("button.add", "Add");
    expect(
      await drive("eval", [
        'JSON.stringify([document.prerendering, document.visibilityState, performance.getEntriesByType("navigation")[0].activationStart > 0, navigation.activation.from?.url.endsWith("/about"), history.length > 1])',
      ]),
    ).toBe('[false,"visible",true,true,true]');
    expect(count("/plain/__data.json")).toBe(before + 1);
  });

  it("preloads link data on touchstart", async () => {
    await goto("/preload");
    const before = count("/slow/__data.json");
    await touchSlowLink("pointerdown");
    await until(async () => count("/slow/__data.json") === before + 1);
    await touchSlowLink("pointerup");
    await touchSlowLink("click");
    await shows(".route", "/slow");
    expect(count("/slow/__data.json")).toBe(before + 1);
  });

  it("renders visited routes offline and launches from their last data", async () => {
    await goto("/offline");
    await shows("main h1", "Offline");
    const visits = Number(await text(".visits"));
    await goto("/stream");
    network.isOffline = true;
    await goto("/about");
    await drive("goto", ["/stream"]);
    await shows("main h1", "Error 500");
    await goto("/offline");
    await shows("main h1", "Offline");
    expect(await text(".visits")).toBe(String(visits));
    await reload();
    await shows("main h1", "Offline");
    expect(await text(".visits")).toBe(String(visits));
    network.isOffline = false;
    await holding("/offline/__data.json", true, async () => {
      await reload();
      await shows(".visits", String(visits));
    });
    await shows(".visits", String(visits + 1));
    expect(await path()).toBe("/offline");
  });

  it("preloads with preloadData and preloadCode", async () => {
    await goto("/preload");
    const before = count("/stream/__data.json");
    await drive("tap", [".data"]);
    await shows(".result", "data 200");
    expect(count("/stream/__data.json")).toBe(before + 1);
    await drive("tap", [".code"]);
    await shows(".result", "code");
  });

  it("fires Navigation API events for router navigations like Chromium", async () => {
    const browser = await chromium.connect(inject("chromium"));
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    try {
      for (const scenario of SCENARIOS)
        expect(await onHeadless(scenario)).toEqual(
          await inChromium(page, scenario),
        );
    } finally {
      await browser.close();
    }
  }, 60_000);
});
