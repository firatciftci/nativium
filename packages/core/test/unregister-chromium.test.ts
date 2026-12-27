import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { afterAll, expect, it } from "vitest";
import { launch } from "@nativium/core/headless";
import {
  sharedChromium,
  WITHOUT_SYSTEM_NOTIFICATIONS,
} from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.ts";

const WORKER = `addEventListener("activate", (event) => event.waitUntil(clients.claim()));
addEventListener("sync", (event) => event.waitUntil(Promise.reject(new Error("no"))));
`;

const server = createServer((request, response) => {
  const isWorker = request.url?.endsWith("sw.js") === true;
  response.writeHead(200, {
    "content-type": isWorker ? "text/javascript" : "text/html",
  });
  response.end(isWorker ? WORKER : "<!doctype html><title>u</title>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const browser = await sharedChromium({
  channel: "chromium",
  args: [WITHOUT_SYSTEM_NOTIFICATIONS],
});

afterAll(async () => {
  server.close();
  await browser.close();
});

async function probe(script: string): Promise<unknown> {
  type Registration = ServiceWorkerRegistration & {
    sync: {
      register: (tag: string) => Promise<void>;
      getTags: () => Promise<Array<string>>;
    };
    cookies: {
      subscribe: (list: Array<{ name: string }>) => Promise<void>;
      getSubscriptions: () => Promise<Array<{ name: string }>>;
    };
  };
  const attempt = async (run: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await run();
    } catch (error) {
      return (error as Error).name;
    }
  };
  const until = async (isDone: () => boolean): Promise<void> => {
    for (let index = 0; index < 200 && !isDone(); index++)
      await new Promise((resolve) => setTimeout(resolve, 10));
  };
  const register = async (): Promise<Registration> => {
    const registration = await navigator.serviceWorker.register(script);
    await until(() => registration.active?.state === "activated");
    return registration as Registration;
  };
  const kept = async (registration: Registration): Promise<unknown> => {
    const shown = await registration.getNotifications();
    const cookies = await registration.cookies.getSubscriptions();
    return [
      shown.map(({ title }) => title),
      await registration.sync.getTags(),
      cookies.map(({ name }) => name),
    ];
  };
  const registration = await register();
  const isControlled = navigator.serviceWorker.controller != null;
  await registration.showNotification("shown", { tag: "shown" });
  await registration.cookies.subscribe([{ name: "session" }]);
  await registration.sync.register("send");
  const before = await kept(registration);
  await registration.unregister();
  const after = await attempt(async () => kept(registration));
  const again = await register();
  return {
    isControlled,
    before,
    after,
    again: await attempt(async () => kept(again)),
  };
}

it.each(["/scoped/sw.js", "/sw.js"])(
  "forgets what %s's registration kept when it's unregistered, as Chromium does",
  async (script) => {
    const context = await browser.newContext({
      permissions: ["notifications", "background-sync"],
    });
    const page = await context.newPage();
    await page.goto(`${origin}/`);
    const expected = await page.evaluate(probe, script);
    await context.close();
    const app = launch(Counter, { url: `${origin}/` });
    app.permissions.set("notifications", "granted");
    try {
      expect(await probe(script)).toEqual(expected);
    } finally {
      await app.destroy();
    }
  },
  30_000,
);

const PUSH = {
  userVisibleOnly: true,
  applicationServerKey:
    "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
};

type PeriodicSync = {
  register: (tag: string) => Promise<void>;
  getTags: () => Promise<Array<string>>;
};

function periodicSync(registration: ServiceWorkerRegistration): PeriodicSync {
  return Reflect.get(registration, "periodicSync") as PeriodicSync;
}

async function registered(script: string): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register(script);
  await expect.poll(() => registration.active?.state).toBe("activated");
  return registration;
}

it.each(["/scoped/sw.js", "/sw.js"])(
  "ends the push subscription and periodic syncs of %s's registration when it's unregistered",
  async (script) => {
    const app = launch(Counter, { url: `${origin}/` });
    app.permissions.set("notifications", "granted");
    try {
      const registration = await registered(script);
      await registration.pushManager.subscribe(PUSH);
      await periodicSync(registration).register("news");
      expect(app.push.isRegistered).toBe(true);
      await registration.unregister();
      await expect.poll(() => app.push.isRegistered).toBe(false);
      const again = await registered(script);
      expect(await again.pushManager.getSubscription()).toBeNull();
      expect(await periodicSync(again).getTags()).toEqual([]);
    } finally {
      await app.destroy();
    }
  },
);

it.each([
  { script: "/scoped/sw.js", isAgain: false },
  { script: "/scoped/sw.js", isAgain: true },
  { script: "/sw.js", isAgain: false },
  { script: "/sw.js", isAgain: true },
])(
  "keeps no push subscription when $script is unregistered while subscribe() runs, registered again: $isAgain",
  async ({ script, isAgain }) => {
    const app = launch(Counter, { url: `${origin}/` });
    app.permissions.set("notifications", "granted");
    try {
      const registration = await registered(script);
      const refused = expect(
        registration.pushManager.subscribe(PUSH),
      ).rejects.toMatchObject({
        name: "AbortError",
        message: "Registration failed - storage error",
      });
      await registration.unregister();
      if (isAgain) await navigator.serviceWorker.register(script);
      await refused;
      await expect.poll(() => app.push.isRegistered).toBe(false);
      const again = await registered(script);
      expect(await again.pushManager.getSubscription()).toBeNull();
    } finally {
      await app.destroy();
    }
  },
);
