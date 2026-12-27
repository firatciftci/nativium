const VERSION = "store";

const tell = async (value) => {
  const list = await clients.matchAll({ includeUncontrolled: true });
  for (const client of list) client.postMessage(value);
};

addEventListener("activate", (event) => event.waitUntil(clients.claim()));

const answer = async ({ mode, title, report }) => {
  try {
    await fetch(report, {
      method: "POST",
      body: `${VERSION} ${title}`,
      signal: AbortSignal.timeout(5000),
    });
  } catch {}
  switch (mode) {
    case "shows": {
      await registration.showNotification(`${VERSION} ${title}`);
      break;
    }
    case "rejects": {
      throw new Error("refused");
    }
    case "hangs": {
      await new Promise(() => {});
    }
  }
};

addEventListener("push", (event) => {
  const message = event.data?.json() ?? {};
  if (message.mode != null) {
    event.waitUntil(answer(message));
    if (message.mode === "throws") throw new Error("thrown");
    return;
  }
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
