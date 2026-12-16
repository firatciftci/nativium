import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import { trackRealmRejection, trackRejection } from "#dom/window-target";
import Counter from "./fixtures/Counter.svelte";

function isKept(promise: unknown): boolean {
  return (
    new PromiseRejectionEvent("x", { promise: promise as Promise<unknown> })
      .promise === promise
  );
}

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

it("fires a frame realm's rejections on the frame's window, as Chromium does", async () => {
  const app = render(Counter);
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const view = frame.contentWindow as Window & typeof globalThis;
  const global = (
    new view.Function("return this") as () => typeof globalThis
  )();
  const events: Array<string> = [];
  const promises: Array<Promise<unknown>> = [];
  const listen =
    (where: string) =>
    (event: Event): void => {
      const rejection = event as PromiseRejectionEvent;
      events.push(`${where} ${event.type} ${String(rejection.reason)}`);
      promises.push(rejection.promise);
      if (event.type === "unhandledrejection") event.preventDefault();
    };
  const onMain = listen("main");
  addEventListener("unhandledrejection", onMain);
  addEventListener("rejectionhandled", onMain);
  view.addEventListener("unhandledrejection", listen("frame"));
  view.addEventListener("rejectionhandled", listen("frame"));
  const framePromise = global.Promise.resolve();
  const mainPromise = Promise.resolve();
  trackRealmRejection(framePromise, "reject", "in frame", global);
  trackRealmRejection(mainPromise, "reject", "in main", globalThis);
  await nextTask();
  expect(events.toSorted((a, b) => a.localeCompare(b))).toEqual([
    "frame unhandledrejection in frame",
    "main unhandledrejection in main",
  ]);
  trackRealmRejection(framePromise, "handle", "in frame", global);
  await nextTask();
  expect(events.at(-1)).toBe("frame rejectionhandled in frame");
  expect(promises).toContain(framePromise);
  expect(promises).toContain(mainPromise);
  removeEventListener("unhandledrejection", onMain);
  removeEventListener("rejectionhandled", onMain);
  frame.remove();
  await app.destroy();
});

it("keeps a promise of any realm in a PromiseRejectionEvent and wraps anything else, as Chromium does", async () => {
  const app = render(Counter);
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const view = frame.contentWindow as Window & typeof globalThis;
  class Sub extends Promise<unknown> {}
  const framePromise = view.Promise.resolve(1);
  const sub = Sub.resolve(2);
  const thenable = { then: 1 };
  expect([
    isKept(framePromise),
    isKept(sub),
    isKept(thenable),
    isKept(3),
  ]).toEqual([true, true, false, false]);
  frame.remove();
  await app.destroy();
});
