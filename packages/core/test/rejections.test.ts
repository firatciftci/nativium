import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import { trackRejection } from "#dom/window-target";
import Counter from "./fixtures/Counter.svelte";

async function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

it("fires unhandledrejection and rejectionhandled as the HTML standard does", async () => {
  const app = render(Counter);
  const events: Array<string> = [];
  const promise = Promise.resolve();
  const handledEarly = Promise.resolve();
  const trusted: Array<boolean> = [];
  const listen = (event: Event): void => {
    trusted.push(event.isTrusted);
    const rejection = event as PromiseRejectionEvent;
    events.push(
      `${event.type} ${rejection.promise === promise} ${String(rejection.reason)} ${event.cancelable}`,
    );
    if (event.type === "unhandledrejection") event.preventDefault();
  };
  addEventListener("unhandledrejection", listen);
  addEventListener("rejectionhandled", listen);
  trackRejection(promise, "reject", "boom");
  trackRejection(handledEarly, "reject", "early");
  trackRejection(handledEarly, "handle", "early");
  expect(events).toEqual([]);
  await nextTask();
  expect(events).toEqual(["unhandledrejection true boom true"]);
  trackRejection(promise, "handle", "boom");
  await nextTask();
  expect(events).toEqual([
    "unhandledrejection true boom true",
    "rejectionhandled true boom false",
  ]);
  expect(trusted).toEqual([true, true]);
  removeEventListener("unhandledrejection", listen);
  removeEventListener("rejectionhandled", listen);
  await app.destroy();
});
