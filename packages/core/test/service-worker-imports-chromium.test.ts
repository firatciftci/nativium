import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const ANSWERING = `addEventListener("message", (event) => event.source.postMessage(result));`;
const served = { version: 1 };
const requests: Array<string> = [];
const origins: Array<string> = [];

const servers = Array.from({ length: 2 }, (_, index) =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://localhost",
    );
    if (index === 1) requests.push(pathname);
    if (pathname !== "/closed.js")
      response.setHeader("access-control-allow-origin", "*");
    if (
      pathname === "/redirect.js" ||
      (pathname === "/later.js" && served.version > 1)
    ) {
      response.writeHead(302, { location: searchParams.get("to") ?? "" });
      response.end();
      return;
    }
    if (pathname === "/version")
      served.version = Number(searchParams.get("is"));
    response.setHeader(
      "content-type",
      pathname.endsWith(".js") ? "text/javascript" : "text/html",
    );
    response.setHeader("cache-control", "no-cache");
    const version = searchParams.has("changes") ? `// ${served.version}\n` : "";
    const imported = JSON.stringify(searchParams.get("import"));
    const bodies: Record<string, string> = {
      "/lib.js": `self.lib = "lib";`,
      "/closed.js": `self.lib = "lib";`,
      "/later.js": `self.lib = "first";`,
      "/classic.js": `${version}let result;
try {
  importScripts(${imported});
  result = lib;
} catch (error) {
  result = [error.name, error.message];
}
${ANSWERING}`,
      "/module.js": `${version}import ${imported};
const result = lib;
${ANSWERING}`,
    };
    response.end(bodies[pathname] ?? "<!doctype html>");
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

async function probe(other: string): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const container = navigator.serviceWorker;
  const tries = async (body: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await body();
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const ask = async (worker: ServiceWorker | null): Promise<unknown> => {
    if (worker == null) return "no worker";
    return new Promise((resolve) => {
      container.addEventListener("message", ({ data }) => resolve(data), {
        once: true,
      });
      container.startMessages();
      worker.postMessage(0);
    });
  };
  const settled = async (worker: ServiceWorker | null): Promise<void> =>
    new Promise((resolve) => {
      const check = (): void => {
        if (worker == null || ["activated", "redundant"].includes(worker.state))
          resolve();
      };
      worker?.addEventListener("statechange", check);
      check();
    });
  const targets = {
    "same origin": "/lib.js",
    "another origin": `${other}/lib.js`,
    "another origin without CORS": `${other}/closed.js`,
  };
  for (const type of ["classic", "module"] as const)
    for (const [place, target] of Object.entries(targets))
      for (const [name, script, isChanging] of [
        ["imported directly", target, false],
        ["redirected at install", "/redirect.js", false],
        ["redirected when the worker changes", "/later.js", true],
        ["redirected when only the import changes", "/later.js", false],
      ] as const) {
        const query = new URLSearchParams({
          import:
            script === target
              ? target
              : `${script}?${new URLSearchParams({ to: target }).toString()}`,
        });
        if (isChanging) query.set("changes", "");
        const key = `${type}, ${place}, ${name}`;
        await fetch("/version?is=1");
        out[key] = await tries(async () => {
          const registration = await container.register(
            `/${type}.js?${query.toString()}`,
            { scope: `/${Object.keys(out).length}/`, type },
          );
          const { installing } = registration;
          const answers = [await ask(installing)];
          await settled(installing);
          if (script === "/later.js") {
            await fetch("/version?is=2");
            const updated = await tries(async () => {
              await registration.update();
              return "updated";
            });
            const next = registration.installing ?? registration.waiting;
            answers.push(updated, next != null, await ask(next ?? installing));
          }
          await registration.unregister();
          return answers;
        });
      }
  return out;
}

it("answers every redirect of a service worker's imports as Chromium does", async () => {
  const other = origins[1] ?? "";
  const browser = await chromium.connect(inject("chromium"));
  const page = await browser.newPage();
  await page.goto(`${origins[0]}/`);
  const expected = await page.evaluate(probe, other);
  await browser.close();
  const wanted = [...requests];
  requests.length = 0;
  const app = launch(Counter, { url: `${origins[0]}/` });
  try {
    const found = await probe(other);
    expect(Object.keys(found)).toHaveLength(24);
    expect(found["classic, another origin, imported directly"]).toEqual([
      "lib",
    ]);
    expect(found["module, another origin, imported directly"]).toEqual(["lib"]);
    expect(found).toEqual(expected);
    expect(requests).toEqual(wanted);
  } finally {
    await app.destroy();
  }
}, 120_000);
