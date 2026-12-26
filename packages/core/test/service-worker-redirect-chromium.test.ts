import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const ANSWERING = `addEventListener("activate", (event) => event.waitUntil(clients.claim()));
addEventListener("message", (event) => event.source.postMessage([location.pathname, self.lib ?? null]));
if (typeof DedicatedWorkerGlobalScope !== "undefined") postMessage([origin, self.lib ?? null]);
addEventListener("connect", (event) => event.ports[0].postMessage([origin, self.lib ?? null]));`;
const served = { isMoved: false, swaps: 0 };
const requests: Array<string> = [];
const origins: Array<string> = [];

const servers = Array.from({ length: 2 }, (_, index) =>
  createServer((request, response) => {
    const { pathname: path, searchParams } = new URL(
      request.url ?? "/",
      "http://localhost",
    );
    if (index === 1) requests.push(path);
    response.setHeader("access-control-allow-origin", "*");
    response.setHeader("access-control-allow-headers", "service-worker");
    const kind = path.split("/").at(-1) ?? "";
    const targets: Record<string, string> = {
      "to-own.js": "/worker.js",
      "to-other.js": `${origins[1]}/worker.js`,
      "own-lib.js": "/lib.js",
      "other-lib.js": `${origins[1]}/lib.js`,
      "moving.js": `${origins[1]}/worker.js`,
    };
    const target = targets[kind];
    if (path === "/move") served.isMoved = true;
    if (kind === "swapping.js" && index === 0 && served.swaps++ > 0) {
      response.writeHead(302, { location: `${origins[1]}/worker.js` });
      response.end();
      return;
    }
    if (
      index === 0 &&
      target != null &&
      (kind !== "moving.js" || served.isMoved)
    ) {
      response.writeHead(302, { location: target });
      response.end();
      return;
    }
    if (kind === "to.js") {
      response.writeHead(Number(searchParams.get("status")), {
        location: searchParams.get("target") ?? "",
      });
      response.end(ANSWERING);
      return;
    }
    response.setHeader(
      "content-type",
      kind.endsWith(".js") ? "text/javascript" : "text/html",
    );
    const bodies: Record<string, string> = {
      "lib.js": `self.lib = "lib";`,
      "classic.js": `importScripts("lib.js");\n${ANSWERING}`,
      "classic-own.js": `importScripts("own-lib.js");\n${ANSWERING}`,
      "classic-other.js": `importScripts("other-lib.js");\n${ANSWERING}`,
      "module.js": `import "./lib.js";\n${ANSWERING}`,
      "module-own.js": `import "./own-lib.js";\n${ANSWERING}`,
      "module-other.js": `import "./other-lib.js";\n${ANSWERING}`,
    };
    response.end(
      bodies[kind] ?? (kind.endsWith(".js") ? ANSWERING : "<!doctype html>"),
    );
  }),
);
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
for (const server of servers)
  origins.push(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);

afterAll(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

async function probe(): Promise<unknown> {
  const out: Record<string, unknown> = {};
  const container = navigator.serviceWorker;
  const tries = async (body: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await body();
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const ask = async (registration: ServiceWorkerRegistration) => {
    const worker = registration.installing ?? registration.active;
    if (worker == null) return "no worker";
    await new Promise<void>((resolve) => {
      const check = (): void => {
        if (worker.state === "activated" || worker.state === "redundant")
          resolve();
      };
      worker.addEventListener("statechange", check);
      check();
    });
    if (worker.state === "redundant") return "redundant";
    return new Promise((resolve) => {
      container.addEventListener("message", ({ data }) => resolve(data), {
        once: true,
      });
      container.startMessages();
      worker.postMessage(0);
    });
  };
  for (const [name, type] of [
    ["to-own.js", "classic"],
    ["to-other.js", "classic"],
    ["to-other.js", "module"],
    ["classic.js", "classic"],
    ["classic-own.js", "classic"],
    ["classic-other.js", "classic"],
    ["module.js", "module"],
    ["module-own.js", "module"],
    ["module-other.js", "module"],
  ] as const) {
    const scope = `/${type}-${name}/`;
    out[`${type} ${name}`] = await tries(async () => {
      const registration = await container.register(`/${name}`, {
        scope,
        type,
      });
      const answer = await ask(registration);
      await registration.unregister();
      return answer;
    });
    out[`${type} ${name} registered`] =
      (await container.getRegistration(scope)) != null;
  }
  const registration = await container.register("/moving.js", { scope: "/m/" });
  out.first = await ask(registration);
  await fetch("/move");
  out.update = await tries(async () => {
    await registration.update();
    return "updated";
  });
  out.waiting = [registration.installing, registration.waiting];
  out.kept = await ask(registration);
  await registration.unregister();
  return out;
}

type WorkerKind = "dedicated" | "shared";

async function probeWorkers([answering, kind, type, tries]: [
  string,
  WorkerKind,
  WorkerType,
  number,
]): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const quiet = "no answer within 10 s";
  const answerOf = async (
    target: MessagePort | Worker,
    failing: SharedWorker | Worker,
  ): Promise<unknown> =>
    new Promise((resolve) => {
      target.addEventListener("message", (event) => {
        resolve((event as MessageEvent).data);
      });
      failing.addEventListener("error", (event) => {
        resolve(event.type);
      });
      setTimeout(resolve, 10_000, quiet);
    });
  const blob = URL.createObjectURL(
    new Blob([answering], { type: "text/javascript" }),
  );
  const scripts: Record<string, string> = {
    worker: "/worker.js",
    "to-own": "/to-own.js",
    "to-other": "/to-other.js",
  };
  const redirect = (status: number, target: string): string =>
    `/to.js?${new URLSearchParams({ status: String(status), target }).toString()}`;
  for (const status of [300, 301, 302, 303, 304, 305, 307, 308])
    scripts[`status ${status}`] = redirect(status, "/worker.js");
  scripts["to blob"] = redirect(302, blob);
  scripts["to data"] = redirect(
    302,
    `data:text/javascript,${encodeURIComponent(answering)}`,
  );
  const named = Object.entries({
    ...scripts,
    own: `/${type}-own.js`,
    other: `/${type}-other.js`,
  });
  for (const [name, script] of named) {
    if (kind === "dedicated") {
      const worker = new Worker(script, { type });
      out[name] = await answerOf(worker, worker);
      worker.terminate();
      continue;
    }
    out[name] = quiet;
    for (let left = tries; left > 0 && out[name] === quiet; left--) {
      const shared = new SharedWorker(script, {
        type,
        name: `${type} ${name}`,
      });
      const answer = answerOf(shared.port, shared);
      shared.port.start();
      out[name] = await answer;
      shared.port.close();
    }
  }
  return out;
}

const WORKERS: Array<[WorkerKind, WorkerType]> = [
  ["dedicated", "classic"],
  ["dedicated", "module"],
  ["shared", "classic"],
  ["shared", "module"],
];

it.each(WORKERS)(
  "loads a worker's first script through redirects within the app's origin only, as Chromium does: %s %s",
  { timeout: 60_000 },
  async (kind, type) => {
    const triesInChromium = 3;
    const browser = await chromium.connect(inject("chromium"));
    const page = await browser.newPage();
    await page.goto(`${origins[0]}/`);
    requests.length = 0;
    const expected = await page.evaluate(probeWorkers, [
      ANSWERING,
      kind,
      type,
      triesInChromium,
    ] as Parameters<typeof probeWorkers>[0]);
    await browser.close();
    const wanted = [...requests];
    requests.length = 0;
    const app = launch(Counter, { url: `${origins[0]}/` });
    try {
      expect(await probeWorkers([ANSWERING, kind, type, 1])).toEqual(expected);
      expect(requests).toEqual(wanted);
      const ran = [origins[0], null];
      const imported = [origins[0], "lib"];
      expect(expected).toMatchObject({
        worker: ran,
        "to-own": ran,
        "to-other": "error",
        "status 307": ran,
        "status 300": "error",
        own: imported,
        other: imported,
      });
    } finally {
      await app.destroy();
    }
  },
);

it("never starts a service worker from another origin's script when its URL starts to redirect", async () => {
  for (const type of ["classic", "module"] as const) {
    served.swaps = 0;
    requests.length = 0;
    const app = launch(Counter, { url: `${origins[0]}/` });
    try {
      const registering = navigator.serviceWorker.register("/swapping.js", {
        scope: "/swapping/",
        type,
      });
      const [settled] = await Promise.allSettled([registering]);
      const registration =
        settled.status === "fulfilled" ? settled.value : null;
      await expect.poll(() => served.swaps).toBeGreaterThan(1);
      await expect.poll(() => registration?.active ?? null).toBeNull();
      expect(requests).toEqual([]);
      await registration?.unregister();
    } finally {
      await app.destroy();
    }
  }
});

it("refuses a service worker's script behind a redirect when it registers and updates, as Chromium does", async () => {
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage();
  await page.goto(`${origins[0]}/`);
  const expected = await page.evaluate(probe);
  await browser.close();
  const wanted = [...requests];
  served.isMoved = false;
  requests.length = 0;
  const app = launch(Counter, { url: `${origins[0]}/` });
  try {
    expect(await probe()).toEqual(expected);
    expect(requests).toEqual(wanted);
  } finally {
    await app.destroy();
  }
});
