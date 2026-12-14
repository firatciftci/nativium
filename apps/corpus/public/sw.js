const install = async () => {
  const cache = await caches.open("corpus-sw");
  await cache.add("/fixtures/data.json");
  await globalThis.skipWaiting();
};

addEventListener("install", (event) => event.waitUntil(install()));

addEventListener("activate", (event) => event.waitUntil(clients.claim()));

addEventListener("message", (event) => {
  if (event.data?.type === "PING")
    event.ports[0]?.postMessage({ type: "PONG", value: event.data.value });
});
