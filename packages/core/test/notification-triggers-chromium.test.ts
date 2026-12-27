import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { afterAll, expect, it } from "vitest";
import { launch } from "@nativium/core/headless";
import {
  sharedChromium,
  WITHOUT_SYSTEM_NOTIFICATIONS,
} from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.ts";

const WORKER = `self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", async (event) => {
  const out = [typeof TimestampTrigger, new TimestampTrigger(9).timestamp];
  try {
    await self.registration.showNotification("w", { tag: "w", showTrigger: new TimestampTrigger(Date.now() + 60000) });
    out.push((await self.registration.getNotifications({ includeTriggered: true, tag: "w" })).map((n) => [n.title, n.showTrigger instanceof TimestampTrigger]));
  } catch (error) {
    out.push([error.name, error.message]);
  }
  event.source.postMessage(out);
});
`;

const server = createServer((request, response) => {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  if (pathname === "/sw.js") {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(WORKER);
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  response.end("<!doctype html><title>t</title>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const browser = await sharedChromium({
  channel: "chromium",
  args: [
    "--enable-experimental-web-platform-features",
    "--disable-blink-features=NotificationConstructor",
    WITHOUT_SYSTEM_NOTIFICATIONS,
  ],
});

afterAll(async () => {
  server.close();
  await browser.close();
});

async function probe(): Promise<unknown> {
  const out: Array<unknown> = [];
  const attempt = async (run: () => unknown): Promise<unknown> => {
    try {
      return ["ok", await run()];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const Trigger = Reflect.get(globalThis, "TimestampTrigger") as new (
    ...args: Array<unknown>
  ) => { timestamp: number };
  const trigger = (at: unknown): unknown => new Trigger(at);
  out.push([
    typeof Trigger,
    Object.getOwnPropertyNames(Trigger.prototype).sort().join(","),
    "showTrigger" in Notification.prototype,
  ]);
  out.push(await attempt(() => new Trigger(5).timestamp));
  out.push(await attempt(() => new Trigger().timestamp));
  out.push(await attempt(() => new Trigger("x").timestamp));
  out.push(await attempt(() => new Trigger(1.7).timestamp));
  out.push(await attempt(() => new Trigger(-3).timestamp));
  out.push(await attempt(() => new Trigger(NaN).timestamp));
  out.push(await attempt(() => (Trigger as unknown as () => unknown)()));
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const show = async (title: string, options: unknown): Promise<unknown> =>
    attempt(async () =>
      registration.showNotification(title, options as NotificationOptions),
    );
  const day = 86_400_000;
  const at = Date.now() + 60_000;
  out.push(await show("later", { tag: "l", showTrigger: trigger(at) }));
  out.push(await show("bad", { showTrigger: {} }));
  out.push(await show("null", { showTrigger: null }));
  out.push(await show("far", { showTrigger: trigger(Date.now() + 368 * day) }));
  out.push(
    await show("near", {
      tag: "n",
      showTrigger: trigger(Date.now() + 366 * day),
    }),
  );
  out.push(
    await show("renotify", {
      renotify: true,
      showTrigger: trigger(Date.now() + 368 * day),
    }),
  );
  const list = async (filter: unknown): Promise<unknown> =>
    attempt(async () => {
      const found = await registration.getNotifications(
        filter as GetNotificationOptions,
      );
      return found
        .map((item) => {
          const shown = item as Notification & {
            showTrigger: { timestamp: number } | null;
          };
          const first = shown.showTrigger;
          return [
            shown.title,
            first?.timestamp === at,
            first === shown.showTrigger,
            first?.constructor.name,
          ];
        })
        .sort();
    });
  out.push(await list({}));
  out.push(await list({ includeTriggered: true }));
  out.push(await list({ includeTriggered: true, tag: "l" }));
  out.push(await list({ includeTriggered: 1, tag: "n" }));
  out.push(
    await attempt(async () => {
      const [found] = await registration.getNotifications({
        includeTriggered: true,
        tag: "n",
      } as GetNotificationOptions);
      found?.close();
      const rest = await registration.getNotifications({
        includeTriggered: true,
      } as GetNotificationOptions);
      return rest.map((item) => item.title);
    }),
  );
  out.push(
    await show("later again", { tag: "l", showTrigger: trigger(at + 1) }),
  );
  out.push(await list({ includeTriggered: true }));
  await new Promise<void>((resolve) => {
    if (navigator.serviceWorker.controller != null) resolve();
    else
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        resolve();
      });
  });
  const reply = new Promise((resolve) => {
    navigator.serviceWorker.addEventListener(
      "message",
      (event) => {
        resolve(event.data);
      },
      { once: true },
    );
  });
  navigator.serviceWorker.controller?.postMessage("go");
  out.push(await reply);
  const remaining = await registration.getNotifications({
    includeTriggered: true,
  } as GetNotificationOptions);
  for (const found of remaining) found.close();
  await registration.unregister();
  return out;
}

it("schedules notifications with TimestampTrigger as Chromium does", async () => {
  const context = await browser.newContext();
  await context.grantPermissions(["notifications"], { origin });
  const page = await context.newPage();
  await page.goto(`${origin}/`);
  const expected = await page.evaluate(probe);
  await context.close();
  const app = launch(Counter, { url: `${origin}/` });
  app.permissions.set("notifications", "granted");
  try {
    expect(await probe()).toEqual(expected);
  } finally {
    await app.destroy();
  }
}, 30_000);

it("shows a triggered notification once its time comes", async () => {
  const app = launch(Counter, { url: `${origin}/` });
  app.permissions.set("notifications", "granted");
  try {
    const registration = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const Trigger = Reflect.get(globalThis, "TimestampTrigger") as new (
      at: number,
    ) => unknown;
    await registration.showNotification("soon", {
      tag: "s",
      showTrigger: new Trigger(Date.now() + 50),
    } as NotificationOptions);
    expect(app.notifications.shown).toEqual([]);
    expect(app.notifications.scheduled.map((request) => request.title)).toEqual(
      ["soon"],
    );
    expect(await registration.getNotifications()).toEqual([]);
    app.notifications.trigger();
    expect(app.notifications.shown).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    app.notifications.trigger();
    expect(app.notifications.shown.map((request) => request.title)).toEqual([
      "soon",
    ]);
    expect(app.notifications.scheduled).toEqual([]);
    const shown = await registration.getNotifications();
    expect(shown.map((found) => found.title)).toEqual(["soon"]);
    await registration.unregister();
  } finally {
    await app.destroy();
  }
}, 30_000);
