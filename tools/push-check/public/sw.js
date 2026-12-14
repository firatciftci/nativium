const tell = async (value) => {
  const list = await clients.matchAll({ includeUncontrolled: true });
  for (const client of list) client.postMessage(value);
};

addEventListener("activate", (event) => event.waitUntil(clients.claim()));

addEventListener("push", (event) => {
  const message = event.data?.json() ?? {};
  const title = message.title ?? "Push Check";
  event.waitUntil(
    Promise.all([
      tell(["push", title]),
      registration.showNotification(title, {
        body: message.body ?? "",
        tag: message.tag,
        icon: "/icon.png",
        badge: "/badge.png",
        image: message.image,
      }),
    ]),
  );
});

addEventListener("sync", (event) => {
  event.waitUntil(
    (async () => {
      const list = await clients.matchAll({ includeUncontrolled: true });
      const isVisible = list.some(
        (client) => client.visibilityState === "visible",
      );
      await tell(["sync", event.tag, isVisible, event.lastChance]);
      if (isVisible && !event.lastChance)
        throw new Error("waits for the app to leave the screen");
    })(),
  );
});
