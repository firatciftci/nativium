import { cacheOrder } from "./cache-order.ts";

addEventListener("message", (event: MessageEvent<string>) => {
  void (async () => {
    postMessage(await cacheOrder(event.data));
  })();
});
