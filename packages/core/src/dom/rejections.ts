import { PromiseRejectionEvent } from "#web/events";
import { fireOnWindow } from "./window-target.ts";

type Rejection = { promise: Promise<unknown>; reason: unknown };

const aboutToBeNotified: Array<Rejection> = [];
const outstanding = new WeakMap<Promise<unknown>, unknown>();
const state = { isScheduled: false };

function fire(
  type: string,
  { promise, reason }: Rejection,
): PromiseRejectionEvent {
  const event = new PromiseRejectionEvent(type, {
    cancelable: type === "unhandledrejection",
    promise,
    reason,
  });
  fireOnWindow(event);
  return event;
}

function logUnhandled(reason: unknown): void {
  const log: unknown = Reflect.get(console, "error");
  if (typeof log === "function")
    Reflect.apply(log, console, ["Uncaught (in promise)", reason]);
}

function notify(): void {
  state.isScheduled = false;
  for (const rejection of aboutToBeNotified.splice(0)) {
    if (!fire("unhandledrejection", rejection).defaultPrevented)
      logUnhandled(rejection.reason);
    outstanding.set(rejection.promise, rejection.reason);
  }
}

export function trackRejection(
  promise: Promise<unknown>,
  operation: "reject" | "handle",
  reason: unknown,
): void {
  if (operation === "reject") {
    aboutToBeNotified.push({ promise, reason });
    if (!state.isScheduled) {
      state.isScheduled = true;
      setTimeout(notify, 0);
    }
    return;
  }
  const index = aboutToBeNotified.findIndex(
    (rejection) => rejection.promise === promise,
  );
  if (index !== -1) {
    aboutToBeNotified.splice(index, 1);
    return;
  }
  if (!outstanding.has(promise)) return;
  outstanding.delete(promise);
  setTimeout(fire, 0, "rejectionhandled", { promise, reason });
}
