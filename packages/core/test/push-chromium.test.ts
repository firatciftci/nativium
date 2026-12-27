import type { Buffer } from "node:buffer";
import type { AddressInfo } from "node:net";
import { sendNotification } from "@nativium/push";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createHttp2Server } from "node:http2";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright-core";
import { afterAll, expect, it } from "vitest";
import { launch } from "@nativium/core/headless";
import { chromiumTmp } from "./fixtures/chromium-tmp.ts";
import { WITHOUT_SYSTEM_NOTIFICATIONS } from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.ts";

const WORKER = `self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
const post = (value) => self.clients.matchAll().then((list) => list[0]?.postMessage(value));
self.addEventListener("push", (event) => {
  const data = event.data;
  event.waitUntil(post(["push", event.constructor.name, data == null ? null : [data.constructor.name, data.text()]]));
});
self.addEventListener("message", async (event) => {
  const out = [];
  const attempt = async (run) => { try { return ["ok", await run()]; } catch (error) { return [error.name, error.message]; } };
  out.push([typeof PushManager, typeof PushSubscription, typeof PushEvent, typeof PushMessageData, typeof PushSubscriptionChangeEvent, Object.getOwnPropertyNames(PushEvent.prototype).sort().join(), Object.getOwnPropertyNames(PushMessageData.prototype).sort().join(), "onpush" in self, "onpushsubscriptionchange" in self]);
  out.push(await attempt(() => { const e = new PushEvent("push", { data: "hi" }); return [e.data.text(), e.data.constructor.name]; }));
  out.push(await attempt(() => { const e = new PushEvent("push", { data: '{"a":1}' }); return [e.data.json(), e.data.arrayBuffer().byteLength, e.data.bytes().length]; }));
  out.push(await attempt(() => new PushEvent("push", {}).data));
  out.push(await attempt(() => { const e = new PushEvent("push", { data: new Uint8Array([104, 105]) }); return [e.data.text(), e.data.blob().size]; }));
  out.push(await attempt(() => new PushEvent("push", { data: "x" }).data.json()));
  out.push(await attempt(() => { const e = new PushSubscriptionChangeEvent("pushsubscriptionchange", {}); return [e.newSubscription, e.oldSubscription]; }));
  out.push(await attempt(() => self.registration.pushManager.permissionState({ userVisibleOnly: true })));
  out.push(await attempt(() => self.registration.pushManager.subscribe({ userVisibleOnly: true })));
  out.push(await attempt(() => self.registration.pushManager.getSubscription()));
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
  response.end("<!doctype html><title>p</title>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const profile = mkdtempSync(path.join(tmpdir(), "nativium-push-"));
const tmp = chromiumTmp(process.env);
const persistent = await chromium.launchPersistentContext(profile, {
  env: tmp.env,
  channel: "chromium",
  args: [WITHOUT_SYSTEM_NOTIFICATIONS],
});
persistent.once("close", tmp.remove);

afterAll(async () => {
  server.close();
  await persistent.close();
  rmSync(profile, { recursive: true, force: true });
}, 60_000);

const KEY =
  "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";

async function probe(key: string): Promise<unknown> {
  const out: Array<unknown> = [];
  const attempt = async (run: () => unknown): Promise<unknown> => {
    try {
      return ["ok", await run()];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const subscribe = async (options: unknown): Promise<unknown> =>
    attempt(async () => {
      const registration = await navigator.serviceWorker.ready;
      return registration.pushManager.subscribe(
        options as PushSubscriptionOptionsInit,
      );
    });
  const four = new Uint8Array(65);
  out.push([
    typeof PushManager,
    Reflect.get(PushManager, "supportedContentEncodings"),
    Object.getOwnPropertyNames(PushManager.prototype).sort().join(","),
    Object.getOwnPropertyNames(PushSubscription.prototype).sort().join(","),
    Object.getOwnPropertyNames(PushSubscriptionOptions.prototype)
      .sort()
      .join(","),
    typeof Reflect.get(globalThis, "PushEvent"),
  ]);
  out.push(await attempt(() => Reflect.construct(PushManager, [])));
  out.push(await attempt(() => Reflect.construct(PushSubscription, [])));
  const registration = await navigator.serviceWorker.register("/sw.js");
  out.push(
    await attempt(async () =>
      registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      }),
    ),
  );
  await navigator.serviceWorker.ready;
  const manager = registration.pushManager;
  out.push(manager === registration.pushManager);
  out.push(await attempt(async () => manager.getSubscription()));
  out.push(await attempt(async () => manager.permissionState()));
  out.push(
    await attempt(async () =>
      manager.permissionState({ userVisibleOnly: true }),
    ),
  );
  out.push(await subscribe(undefined));
  out.push(await subscribe({}));
  out.push(await subscribe({ userVisibleOnly: true }));
  out.push(await subscribe({ applicationServerKey: key }));
  out.push(
    await subscribe({ userVisibleOnly: true, applicationServerKey: "abc" }),
  );
  out.push(
    await subscribe({ userVisibleOnly: true, applicationServerKey: "!!!" }),
  );
  out.push(
    await subscribe({ userVisibleOnly: true, applicationServerKey: `${key}=` }),
  );
  out.push(
    await subscribe({ userVisibleOnly: true, applicationServerKey: four }),
  );
  out.push(
    await subscribe({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array(10).buffer,
    }),
  );
  out.push(
    await subscribe({ userVisibleOnly: true, applicationServerKey: null }),
  );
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
  await registration.unregister();
  return out;
}

async function compare(isGranted: boolean): Promise<void> {
  await persistent.clearPermissions();
  if (isGranted)
    await persistent.grantPermissions(["notifications"], { origin });
  const page = await persistent.newPage();
  await page.goto(`${origin}/`);
  const expected = await page.evaluate(probe, KEY);
  await page.close();
  const app = launch(Counter, { url: `${origin}/` });
  if (isGranted) app.permissions.set("notifications", "granted");
  try {
    expect(await probe(KEY)).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

it("checks push subscriptions and push events as Chrome on Android does", async () => {
  await compare(false);
  await compare(true);
}, 30_000);

it("subscribes, delivers encrypted pushes to the worker, and unsubscribes", async () => {
  const app = launch(Counter, { url: `${origin}/` });
  app.permissions.set("notifications", "granted");
  try {
    const container = navigator.serviceWorker;
    const registration = await container.register("/sw.js");
    await container.ready;
    await new Promise<void>((resolve) => {
      if (container.controller != null) resolve();
      else
        container.addEventListener("controllerchange", () => {
          resolve();
        });
    });
    const manager = registration.pushManager;
    const subscription = await manager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: KEY,
    });
    expect(subscription.endpoint).toMatch(/^headless:push\?subscription=/);
    expect(subscription.expirationTime).toBeNull();
    expect(subscription.getKey("p256dh")?.byteLength).toBe(65);
    expect(subscription.getKey("auth")?.byteLength).toBe(16);
    expect(subscription.getKey("auth")).toBe(subscription.getKey("auth"));
    expect(subscription.options.applicationServerKey?.byteLength).toBe(65);
    const json = subscription.toJSON();
    expect(Object.keys(json)).toEqual(["endpoint", "expirationTime", "keys"]);
    const again = await manager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: KEY,
    });
    expect(again.endpoint).toBe(subscription.endpoint);
    const other = new Uint8Array(65);
    other[0] = 4;
    await expect(
      manager.subscribe({ userVisibleOnly: true, applicationServerKey: other }),
    ).rejects.toMatchObject({ name: "InvalidStateError" });
    const current = await manager.getSubscription();
    expect(current?.endpoint).toBe(subscription.endpoint);
    const pushed: Array<unknown> = [];
    container.addEventListener("message", (event) => {
      pushed.push(event.data);
    });
    const encoded = {
      endpoint: json.endpoint ?? "",
      keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
    };
    await app.push.send(encoded, "hello there");
    await app.push.send(encoded);
    await app.push.send(encoded, new TextEncoder().encode('{"n":1}'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pushed).toEqual([
      ["push", "PushEvent", ["PushMessageData", "hello there"]],
      ["push", "PushEvent", null],
      ["push", "PushEvent", ["PushMessageData", '{"n":1}']],
    ]);
    expect(await subscription.unsubscribe()).toBe(true);
    expect(await subscription.unsubscribe()).toBe(false);
    expect(await manager.getSubscription()).toBeNull();
    expect(app.push.isRegistered).toBe(false);
    app.push.isAvailable = false;
    await expect(
      manager.subscribe({ userVisibleOnly: true, applicationServerKey: KEY }),
    ).rejects.toMatchObject({
      name: "AbortError",
      message: "Registration failed - push service not available",
    });
    await registration.unregister();
  } finally {
    await app.destroy();
  }
}, 30_000);

it("shows Chrome's generic notification when a hidden app's pushes run out of budget", async () => {
  const app = launch(Counter, { url: `${origin}/` });
  app.permissions.set("notifications", "granted");
  try {
    const container = navigator.serviceWorker;
    const registration = await container.register("/sw.js");
    await container.ready;
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: KEY,
    });
    const json = subscription.toJSON();
    const encoded = {
      endpoint: json.endpoint ?? "",
      keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
    };
    app.setHidden(true);
    for (let index = 0; index < 24; index++) await app.push.send(encoded);
    expect(app.notifications.shown).toEqual([]);
    await app.push.send(encoded);
    expect(
      app.notifications.shown.map(({ title, body, isSilent, record }) => [
        title,
        body,
        isSilent,
        record,
      ]),
    ).toEqual([
      [
        new URL(origin).host,
        "This site has been updated in the background.",
        true,
        "",
      ],
    ]);
    expect(await registration.getNotifications()).toEqual([]);
    await registration.unregister();
  } finally {
    await app.destroy();
  }
}, 30_000);

it("receives a push that @nativium/push sends to an apns: endpoint", async () => {
  const app = launch(Counter, { url: `${origin}/` });
  app.permissions.set("notifications", "granted");
  const apns = createHttp2Server();
  apns.on("request", (request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => {
      text += chunk.toString();
    });
    request.on("end", () => {
      const { nativium } = JSON.parse(text) as {
        nativium: { subscription: string; payload: string };
      };
      response.writeHead(200);
      response.end();
      void app.push.deliver(nativium.subscription, nativium.payload);
    });
  });
  await new Promise<void>((resolve) => {
    apns.listen(0, "127.0.0.1", resolve);
  });
  try {
    const container = navigator.serviceWorker;
    const registration = await container.register("/sw.js");
    await container.ready;
    await new Promise<void>((resolve) => {
      if (container.controller != null) resolve();
      else
        container.addEventListener("controllerchange", () => {
          resolve();
        });
    });
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: KEY,
    });
    const json = subscription.toJSON();
    const pushed: Array<unknown> = [];
    container.addEventListener("message", (event) => {
      pushed.push(event.data);
    });
    const id = new URL(json.endpoint ?? "").searchParams.get("subscription");
    await sendNotification(
      {
        endpoint: `apns:token?topic=dev.example&subscription=${id}`,
        keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
      },
      "sent from a server",
      {
        apns: {
          keyId: "KEY1234567",
          teamId: "TEAM123456",
          privateKey: generateKeyPairSync("ec", {
            namedCurve: "prime256v1",
          }).privateKey.export({ format: "pem", type: "pkcs8" }),
          origin: `http://127.0.0.1:${(apns.address() as AddressInfo).port}`,
        },
      },
    );
    await expect
      .poll(() => pushed)
      .toEqual([
        ["push", "PushEvent", ["PushMessageData", "sent from a server"]],
      ]);
    await registration.unregister();
  } finally {
    apns.close();
    await app.destroy();
  }
});
