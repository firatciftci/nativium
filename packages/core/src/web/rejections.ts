import { PromiseRejectionEvent } from "./events.ts";

type Rejection = { promise: Promise<unknown>; reason: unknown };
export type Tracker = (
  promise: Promise<unknown>,
  operation: "reject" | "handle",
  reason: unknown,
  global?: object,
) => void;

function logUnhandled(reason: unknown): void {
  const log: unknown = Reflect.get(console, "error");
  if (typeof log === "function")
    Reflect.apply(log, console, ["Uncaught (in promise)", reason]);
}

export function rejectionTracker(
  deliver: (event: PromiseRejectionEvent) => void,
): Tracker {
  const aboutToBeNotified: Array<Rejection> = [];
  const outstanding = new WeakMap<Promise<unknown>, unknown>();
  const state = { isScheduled: false };
  const fire = (
    type: string,
    { promise, reason }: Rejection,
  ): PromiseRejectionEvent => {
    const event = new PromiseRejectionEvent(type, {
      cancelable: type === "unhandledrejection",
      promise,
      reason,
    });
    deliver(event);
    return event;
  };
  const notify = (): void => {
    state.isScheduled = false;
    for (const rejection of aboutToBeNotified.splice(0)) {
      if (!fire("unhandledrejection", rejection).defaultPrevented)
        logUnhandled(rejection.reason);
      outstanding.set(rejection.promise, rejection.reason);
    }
  };
  return (promise, operation, reason) => {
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
    const stored = outstanding.get(promise);
    outstanding.delete(promise);
    setTimeout(fire, 0, "rejectionhandled", { promise, reason: stored });
  };
}

export function trackRejections(tracker: Tracker): void {
  const hermes = Reflect.get(globalThis, "HermesInternal") as
    | {
        enablePromiseRejectionTracker?: (options: {
          hostPromiseRejectionTracker: Tracker;
        }) => void;
      }
    | undefined;
  hermes?.enablePromiseRejectionTracker?.({
    hostPromiseRejectionTracker: tracker,
  });
}
