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
const log = [];
const record = (event) => {
  const n = event.notification;
  log.push([event.type, event.constructor.name, event.action, event.reply, n.constructor.name, n.title, n.body, n.tag, n.data, n.actions.map((a) => a.action), Object.isFrozen(n.actions)]);
  if (event.action === "close") n.close();
};
self.addEventListener("notificationclick", (event) => {
  record(event);
  event.waitUntil(self.clients.matchAll().then((list) => list[0]?.postMessage(log)));
});
self.addEventListener("notificationclose", (event) => {
  record(event);
  event.waitUntil(self.clients.matchAll().then((list) => list[0]?.postMessage(log)));
});
self.addEventListener("message", async (event) => {
  const out = [];
  const attempt = async (run) => { try { return ["ok", await run()]; } catch (error) { return [error.name, error.message]; } };
  out.push([typeof Notification, Notification.permission, Notification.maxActions, typeof Notification.requestPermission, typeof NotificationEvent, Object.getOwnPropertyNames(NotificationEvent.prototype).sort().join()]);
  out.push(await attempt(() => new NotificationEvent("notificationclick")));
  out.push(await attempt(() => new NotificationEvent("notificationclick", {})));
  out.push(await attempt(() => new NotificationEvent("notificationclick", { notification: {} })));
  out.push(await attempt(() => self.registration.showNotification("from worker", { tag: "w" })));
  event.source.postMessage(out);
});
`;

const server = createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  if (path === "/sw.js") {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(WORKER);
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  response.end("<!doctype html><title>n</title>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const androidBrowser = await sharedChromium({
  channel: "chromium",
  args: [
    "--enable-experimental-web-platform-features",
    "--enable-blink-features=NotificationContentImage",
    "--disable-blink-features=NotificationConstructor",
    WITHOUT_SYSTEM_NOTIFICATIONS,
  ],
});
const imageBrowser = await sharedChromium({
  channel: "chromium",
  args: [
    "--enable-blink-features=NotificationContentImage",
    WITHOUT_SYSTEM_NOTIFICATIONS,
  ],
});

afterAll(async () => {
  server.close();
  await androidBrowser.close();
  await imageBrowser.close();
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
  const show = async (options: unknown): Promise<unknown> =>
    attempt(async () => {
      const registration = await navigator.serviceWorker.ready;
      return registration.showNotification("x", options as NotificationOptions);
    });
  out.push(await attempt(() => new Notification("x")));
  const dedicated = `const attempt = (run) => { try { return ["ok", run()]; } catch (error) { return [error.name, error.message]; } };
postMessage([
  [Notification.permission, Notification.maxActions, typeof Notification.requestPermission],
  Object.getOwnPropertyNames(Notification.prototype).sort().join(),
  attempt(() => new Notification("x")),
  attempt(() => new Notification()),
  [typeof PushManager, typeof PushSubscription, typeof PushSubscriptionOptions, PushManager.supportedContentEncodings],
  attempt(() => new PushManager()),
]);`;
  const worker = new Worker(
    URL.createObjectURL(new Blob([dedicated], { type: "text/javascript" })),
  );
  out.push(
    await new Promise((resolve) => {
      worker.addEventListener("message", (event) => {
        resolve(event.data);
      });
    }),
  );
  worker.terminate();
  out.push([
    Object.getOwnPropertyNames(Notification.prototype).sort().join(","),
    Object.getOwnPropertyNames(Notification).sort().join(","),
    Notification.permission,
    Reflect.get(Notification, "maxActions"),
  ]);
  const registration = await navigator.serviceWorker.register("/sw.js");
  out.push(await attempt(async () => registration.showNotification("early")));
  await navigator.serviceWorker.ready;
  out.push(
    await attempt(async () =>
      (registration.showNotification as unknown as () => Promise<void>)(),
    ),
  );
  out.push(await show({ dir: "up" }));
  out.push(await show({ actions: [{ action: "a" }] }));
  out.push(await show({ actions: [{ title: "a" }] }));
  out.push(await show({ renotify: true }));
  out.push(await show({ silent: true, vibrate: [1] }));
  out.push(await show({ data: () => 1 }));
  out.push(await show(5));
  out.push(await show({ icon: "http://[", tag: "t" }));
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
  const remaining = await registration.getNotifications();
  for (const found of remaining) found.close();
  await registration.unregister();
  return out;
}

async function compare(isGranted: boolean): Promise<void> {
  const context = await androidBrowser.newContext();
  if (isGranted) await context.grantPermissions(["notifications"], { origin });
  const page = await context.newPage();
  await page.goto(`${origin}/`);
  const expected = await page.evaluate(probe);
  await context.close();
  const app = launch(Counter, { url: `${origin}/` });
  if (isGranted) app.permissions.set("notifications", "granted");
  try {
    expect(await probe()).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

const MEDIA = [
  {
    tag: "m",
    icon: "icon.png",
    image: "/image.png",
    badge: "https://example.com/badge.png",
    vibrate: [20_000, 0, 30, 40, ...ones(120)],
    requireInteraction: true,
  },
  { tag: "v", vibrate: 7 },
  { tag: "e", icon: "", image: "http://[", vibrate: [] },
];

function ones(count: number): Array<number> {
  const list: Array<number> = [];
  for (let index = 0; index < count; index++) list.push(1);
  return list;
}

type Shown = {
  icon: string;
  image: string;
  badge: string;
  vibrate: ReadonlyArray<number>;
  requireInteraction: boolean;
};

function attributes(found: Shown): unknown {
  return [
    found.icon,
    found.image,
    found.badge,
    found.vibrate,
    Object.isFrozen(found.vibrate),
    found.requireInteraction,
  ];
}

it("reads icon, image, badge, vibrate, and requireInteraction as Chrome on Android does", async () => {
  const context = await imageBrowser.newContext();
  const page = await context.newPage();
  await page.goto(`${origin}/`);
  const expected = await page.evaluate(
    (list) =>
      list.map((options): Array<unknown> => {
        const found = new Notification("x", options);
        return [
          found.icon,
          Reflect.get(found, "image") as unknown,
          Reflect.get(found, "badge") as unknown,
          Reflect.get(found, "vibrate") as unknown,
          Object.isFrozen(Reflect.get(found, "vibrate")),
          found.requireInteraction,
        ];
      }),
    MEDIA,
  );
  await context.close();
  const app = launch(Counter, { url: `${origin}/` });
  app.permissions.set("notifications", "granted");
  try {
    const registration = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const actual: Array<unknown> = [];
    for (const options of MEDIA) {
      await registration.showNotification("x", options);
      const [found] = await registration.getNotifications({ tag: options.tag });
      actual.push(attributes(found as unknown as Shown));
    }
    expect(actual).toEqual(expected);
    await registration.showNotification("x", {
      ...MEDIA[0],
      actions: [{ action: "a", title: "A", icon: "a.png" }],
    } as unknown as NotificationOptions);
    const shown = app.notifications.shown.find((item) =>
      item.key.endsWith("#m"),
    );
    expect([
      shown?.icon,
      shown?.image,
      shown?.badge,
      shown?.vibrate,
      shown?.buttons,
    ]).toEqual([
      `${origin}/icon.png`,
      `${origin}/image.png`,
      "https://example.com/badge.png",
      [10_000, 0, 30, 40, ...ones(95)],
      [{ action: "a", title: "A", icon: `${origin}/a.png` }],
    ]);
    await registration.unregister();
  } finally {
    await app.destroy();
  }
}, 30_000);

it("checks notification options and permission as Chrome on Android does", async () => {
  await compare(false);
  await compare(true);
}, 30_000);

function titles(list: Array<Notification>): Array<string> {
  return list.map((found) => found.title);
}

it("shows, lists, replaces, and closes notifications and fires notification events", async () => {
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
    await registration.showNotification("first", {
      body: "one",
      tag: "a",
      data: { n: 1 },
      actions: [
        { action: "open", title: "Open" },
        { action: "close", title: "Close" },
        { action: "extra", title: "Extra" },
      ],
    } as NotificationOptions);
    await registration.showNotification("second", { tag: "b", data: [2] });
    await registration.showNotification("third", { tag: "a", data: 3 });
    const listed = await registration.getNotifications();
    expect(
      listed.map((found) => [found.title, found.tag, found.data as unknown]),
    ).toEqual([
      ["second", "b", [2]],
      ["third", "a", 3],
    ]);
    expect(titles(await registration.getNotifications({ tag: "b" }))).toEqual([
      "second",
    ]);
    expect(app.notifications.shown.map((shown) => shown.title)).toEqual([
      "second",
      "third",
    ]);
    await registration.showNotification("fourth", {
      tag: "c",
      data: { n: 4 },
      actions: [
        { action: "open", title: "Open" },
        { action: "close", title: "Close" },
      ],
    } as NotificationOptions);
    const fourth = app.notifications.shown.find(
      (shown) => shown.title === "fourth",
    );
    expect(fourth?.buttons).toEqual([
      { action: "open", title: "Open", icon: "" },
      { action: "close", title: "Close", icon: "" },
    ]);
    const message = async (): Promise<unknown> =>
      new Promise((resolve) => {
        container.addEventListener(
          "message",
          (event) => {
            resolve(event.data);
          },
          { once: true },
        );
      });
    let next = message();
    app.notifications.click(fourth?.id ?? "", "close");
    expect(await next).toEqual([
      [
        "notificationclick",
        "NotificationEvent",
        "close",
        null,
        "Notification",
        "fourth",
        "",
        "c",
        { n: 4 },
        ["open", "close"],
        true,
      ],
    ]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(titles(await registration.getNotifications())).toEqual([
      "second",
      "third",
    ]);
    const second = app.notifications.shown.find(
      (shown) => shown.title === "second",
    );
    next = message();
    app.notifications.dismiss(second?.id ?? "");
    const log = (await next) as Array<Array<unknown>>;
    expect(log.at(-1)?.slice(0, 6)).toEqual([
      "notificationclose",
      "NotificationEvent",
      "",
      null,
      "Notification",
      "second",
    ]);
    expect(titles(await registration.getNotifications())).toEqual(["third"]);
    await registration.unregister();
  } finally {
    await app.destroy();
  }
});
