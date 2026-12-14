import type { AddressInfo } from "node:net";
import { render } from "@nativium/svelte/headless";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, expect, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const WORKER = `self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
const tell = async (value) => { for (const client of await self.clients.matchAll({ includeUncontrolled: true })) client.postMessage(value); };
const attempt = async (run) => { try { return ["ok", await run()]; } catch (error) { return [error.name, error.message]; } };
for (const type of ["backgroundfetchsuccess", "backgroundfetchfail", "backgroundfetchabort"])
  self.addEventListener(type, (event) => {
    const first = type === "backgroundfetchabort" ? typeof event.updateUI : (() => { try { event.updateUI({ title: "done" }); return "ok"; } catch (error) { return [error.name, error.message]; } })();
    event.waitUntil((async () => {
      const r = event.registration;
      const second = type === "backgroundfetchabort" ? null : await attempt(() => event.updateUI({ title: "again" }));
      const records = await attempt(() => r.matchAll());
      const responses = records[0] === "ok" ? await Promise.all(records[1].map(async (record) => {
        const response = await attempt(() => record.responseReady);
        return [record.constructor.name, record.request.method, record.request.url.replace(location.origin, ""), response[0] === "ok" ? [response[1].status, response[1].url.replace(location.origin, ""), (await response[1].text()).length, response[1].type] : response];
      })).then((list) => list.sort((a, b) => a[2].localeCompare(b[2]))) : records;
      self.lastRegistration = r;
      self.lastEvent = event;
      await tell([type, event.constructor.name, r.id, r.result, r.failureReason, r.downloaded, r.downloadTotal, r.uploadTotal, r.uploaded, r.recordsAvailable, first, second, responses]);
    })());
  });
self.addEventListener("message", async (event) => {
  if (event.data === "after") {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const r = self.lastRegistration;
    event.source.postMessage(["after", r.recordsAvailable, await attempt(() => r.matchAll()), await attempt(() => self.lastEvent.updateUI({}))]);
    return;
  }
  const out = [];
  out.push([typeof BackgroundFetchEvent, typeof BackgroundFetchUpdateUIEvent, typeof BackgroundFetchManager, Object.getOwnPropertyNames(BackgroundFetchEvent.prototype).sort().join(), Object.getOwnPropertyNames(BackgroundFetchUpdateUIEvent.prototype).sort().join()]);
  out.push(await attempt(() => new BackgroundFetchEvent("x")));
  out.push(await attempt(() => new BackgroundFetchEvent("x", {})));
  out.push(await attempt(() => new BackgroundFetchEvent("x", { registration: 5 })));
  out.push(await attempt(() => self.registration.backgroundFetch.fetch("w", "/file")));
  out.push(await attempt(() => self.registration.backgroundFetch.fetch("w", [])));
  out.push(await attempt(() => self.registration.backgroundFetch.getIds()));
  event.source.postMessage(["worker", out]);
});
`;

const CLICK_WORKER = `self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("backgroundfetchclick", (event) => {
  event.waitUntil((async () => {
    for (const client of await self.clients.matchAll({ includeUncontrolled: true }))
      client.postMessage([event.type, event.constructor.name, event.registration.id, event.registration.result]);
  })());
});
self.addEventListener("backgroundfetchsuccess", (event) => {
  event.updateUI({ title: "Downloaded" });
});
`;

const server = createServer((request, response) => {
  const url = request.url ?? "/";
  if (url.startsWith("/sw-click.js")) {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(CLICK_WORKER);
  } else if (url.startsWith("/sw.js")) {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(WORKER);
  } else if (url.startsWith("/file")) {
    const send = (): void => {
      if (response.destroyed) return;
      response.writeHead(200, {
        "content-type": "text/plain",
        "content-length": "1000",
      });
      response.end("x".repeat(1000));
    };
    if (url.includes("slow")) setTimeout(send, 3000);
    else send();
  } else if (url.startsWith("/missing")) {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("no");
  } else {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>b</title>");
  }
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

afterAll(() => {
  server.close();
});

async function probe(): Promise<unknown> {
  type Registration = EventTarget & {
    id: string;
    uploadTotal: number;
    uploaded: number;
    downloadTotal: number;
    downloaded: number;
    result: string;
    failureReason: string;
    recordsAvailable: boolean;
    abort: () => Promise<boolean>;
    match: (...args: Array<unknown>) => Promise<unknown>;
    matchAll: (...args: Array<unknown>) => Promise<Array<unknown>>;
  };
  type Manager = {
    fetch: (...args: Array<unknown>) => Promise<Registration>;
    get: (...args: Array<unknown>) => Promise<Registration | undefined>;
    getIds: () => Promise<Array<string>>;
  };
  const out: Array<unknown> = [];
  const log: Array<Array<unknown>> = [];
  const container = navigator.serviceWorker;
  container.addEventListener("message", (event) => {
    log.push(event.data as Array<unknown>);
  });
  const attempt = async (run: () => unknown): Promise<unknown> => {
    try {
      return ["ok", await run()];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const until = async (): Promise<void> => {
    for (let index = 0; index < 1000 && log.length === 0; index++)
      await new Promise((resolve) => setTimeout(resolve, 10));
  };
  const manager = (registration: ServiceWorkerRegistration): Manager =>
    Reflect.get(registration, "backgroundFetch") as Manager;
  const proto = (name: string): string =>
    Object.getOwnPropertyNames(
      (Reflect.get(globalThis, name) as { prototype: object }).prototype,
    )
      .sort()
      .join(",");
  const fields = (r: Registration): Array<unknown> => [
    r.constructor.name,
    r.id,
    r.uploadTotal,
    r.uploaded,
    r.downloadTotal,
    r.downloaded,
    r.result,
    r.failureReason,
    r.recordsAvailable,
  ];
  const early = await container.register("/sw.js");
  out.push(await attempt(async () => manager(early).fetch("e", "/file")));
  out.push(await attempt(async () => manager(early).fetch("e", [])));
  out.push(await attempt(async () => manager(early).getIds()));
  const registration = await container.ready;
  if (container.controller == null)
    await new Promise((resolve) => {
      container.addEventListener("controllerchange", resolve, { once: true });
    });
  const bgf = manager(registration);
  out.push(
    proto("BackgroundFetchManager"),
    proto("BackgroundFetchRegistration"),
    proto("BackgroundFetchRecord"),
    typeof Reflect.get(globalThis, "BackgroundFetchEvent"),
  );
  out.push(await attempt(async () => bgf.fetch()));
  out.push(await attempt(async () => bgf.fetch("a")));
  out.push(await attempt(async () => bgf.fetch("a", [])));
  out.push(
    await attempt(async () =>
      bgf.fetch("m", new Request("/file", { mode: "no-cors" })),
    ),
  );
  out.push(await attempt(async () => bgf.fetch("u", "http://[x")));
  out.push(await attempt(async () => bgf.fetch("u", "data:text/plain,x")));
  out.push(
    await attempt(async () =>
      bgf.fetch("i", "/file", { icons: [{ sizes: "1x1" }] }),
    ),
  );
  out.push(await attempt(async () => bgf.get()));
  out.push(await attempt(async () => bgf.get("none")));
  const ok = await bgf.fetch("ok", ["/file", "/file?2"], {
    title: "T",
    downloadTotal: 2000,
  });
  const progress: Array<unknown> = [];
  ok.addEventListener("progress", () => {
    progress.push([ok.downloaded, ok.result, ok.failureReason]);
  });
  out.push(fields(ok));
  out.push(await attempt(async () => bgf.fetch("ok", "/file")));
  out.push(await attempt(async () => bgf.getIds()));
  out.push(
    await attempt(async () => {
      const found = await bgf.get("ok");
      return found?.id;
    }),
  );
  await until();
  out.push(log.shift());
  out.push(progress.at(-1), fields(ok));
  out.push(await attempt(async () => bgf.getIds()));
  out.push(await attempt(async () => bgf.get("ok")));
  out.push(await attempt(async () => ok.abort()));
  out.push(await attempt(async () => ok.match()));
  out.push(
    await attempt(async () => {
      const record = (await ok.match("/file?2#hash")) as {
        request: Request;
        responseReady: Promise<Response>;
      };
      const response = await record.responseReady;
      return [record.request.url.replace(location.origin, ""), response.status];
    }),
  );
  out.push(
    await attempt(async () => {
      const post = (): Request =>
        new Request("/file", { method: "POST", body: "x" });
      const ignoringSearch = await ok.matchAll("/file", { ignoreSearch: true });
      const exact = await ok.matchAll("/file");
      const posted = await ok.matchAll(post());
      const ignoringMethod = await ok.matchAll(post(), { ignoreMethod: true });
      return [
        ignoringSearch.length,
        exact.length,
        await ok.match("/nothing"),
        posted.length,
        ignoringMethod.length,
      ];
    }),
  );
  container.controller?.postMessage("after");
  await until();
  out.push(log.shift());
  const posted = await bgf.fetch(
    7,
    new Request("/file", { method: "POST", body: "hello" }),
  );
  out.push(fields(posted));
  await until();
  out.push(log.shift());
  await bgf.fetch("missing", ["/file", "/missing"]);
  await until();
  out.push(log.shift());
  await bgf.fetch("total", "/file", { downloadTotal: 10 });
  await until();
  out.push(log.shift());
  await bgf.fetch("cross", "https://example.invalid/x");
  await until();
  out.push(log.shift());
  const aborted = await bgf.fetch("abort", "/file?slow");
  out.push(
    await attempt(async () => [await aborted.abort(), await aborted.abort()]),
  );
  out.push(fields(aborted));
  await until();
  out.push(log.shift());
  container.controller?.postMessage("worker");
  await until();
  out.push(log.shift());
  await registration.unregister();
  return out;
}

const chromiumResult: { value: unknown } = { value: null };

beforeAll(async () => {
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage();
    await page.goto(`${origin}/`);
    chromiumResult.value = await page.evaluate(probe);
  } finally {
    await browser.close();
  }
}, 120_000);

it("fetches in the background and fires the worker events as Chromium does", async () => {
  const app = render(Counter, { url: `${origin}/` });
  try {
    expect(await probe()).toEqual(chromiumResult.value);
  } finally {
    await app.destroy();
  }
}, 60_000);

it("shows the fetch's title, takes the worker's new title, and fires backgroundfetchclick", async () => {
  const app = render(Counter, { url: `${origin}/` });
  try {
    const log: Array<Array<unknown>> = [];
    navigator.serviceWorker.addEventListener("message", (event) => {
      log.push(event.data as Array<unknown>);
    });
    await navigator.serviceWorker.register("/sw-click.js");
    const registration = await navigator.serviceWorker.ready;
    const manager = Reflect.get(registration, "backgroundFetch") as {
      fetch: (
        id: string,
        request: string,
        options: object,
      ) => Promise<{ id: string; result: string }>;
    };
    const fetched = await manager.fetch("slow", "/file?slow", {
      title: "Episode 1",
      icons: [{ src: "/icon.png" }],
    });
    const [job] = app.backgroundFetch.jobs;
    expect([job?.title, job?.icon, job?.requests.length]).toEqual([
      "Episode 1",
      `${origin}/icon.png`,
      1,
    ]);
    app.backgroundFetch.click(job!.key);
    await expect
      .poll(() => log, { timeout: 10_000 })
      .toEqual([["backgroundfetchclick", "BackgroundFetchEvent", "slow", ""]]);
    await expect
      .poll(() => fetched.result, { timeout: 10_000 })
      .toBe("success");
    await expect
      .poll(() => app.backgroundFetch.jobs[0]?.title, { timeout: 10_000 })
      .toBe("Downloaded");
  } finally {
    await app.destroy();
  }
}, 60_000);
