import type { Buffer } from "node:buffer";
import type { AddressInfo } from "node:net";
import { sendNotification } from "@nativium/push";
import { render } from "@nativium/svelte/headless";
import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import { createServer as createHttp2Server } from "node:http2";
import { afterAll, expect, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const WORKER = `self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("push", (event) => {
  const data = event.data;
  event.waitUntil(self.clients.matchAll().then((list) => list[0]?.postMessage(["push", event.constructor.name, data == null ? null : [data.constructor.name, data.text()]])));
});
`;

const server = createServer((request, response) => {
  const isWorker =
    new URL(request.url ?? "/", "http://localhost").pathname === "/sw.js";
  response.writeHead(200, {
    "content-type": isWorker ? "text/javascript" : "text/html",
  });
  response.end(isWorker ? WORKER : "<!doctype html><title>p</title>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

afterAll(() => {
  server.close();
});

const KEY =
  "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";

it("receives a push that @nativium/push sends to an apns: endpoint", async () => {
  const app = render(Counter, { url: `${origin}/` });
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
