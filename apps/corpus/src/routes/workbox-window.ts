import { Workbox } from "workbox-window";
import type { Route } from "#probe";

const route: Route = async (_root, probe) => {
  probe.equal("supported", "serviceWorker" in navigator, true);
  const workbox = new Workbox("/sw.js");
  let activations = 0;
  workbox.addEventListener("activated", () => {
    activations += 1;
  });
  const registration = await workbox.register();
  probe.ok("registration", registration != null);
  const active = await workbox.active;
  await probe.waitFor("activated", () => active.state === "activated");
  await probe.waitFor("activated event", () => activations > 0);
  const reply = (await workbox.messageSW({ type: "PING", value: 7 })) as {
    type: string;
    value: number;
  };
  probe.equal("messageSW", reply, { type: "PONG", value: 7 });
  const cache = await caches.open("corpus-sw");
  const cached = await cache.match("/fixtures/data.json");
  probe.equal(
    "precached by the worker",
    cached == null ? null : await cached.json(),
    { name: "corpus", items: [1, 2, 3] },
  );
  await registration?.unregister();
};

export default route;
