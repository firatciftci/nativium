import type { Host } from "#host";
import { held } from "./callback-realms.ts";

type Frame = ReadonlyMap<object, unknown>;
export type PromiseJobCallbacks = NonNullable<Host["setPromiseJobCallbacks"]>;

const EMPTY: Frame = new Map();
const state: { frame: Frame; saved: Array<Frame>; isWatching: boolean } = {
  frame: EMPTY,
  saved: [],
  isWatching: false,
};

export const promiseJobHost: { set: PromiseJobCallbacks | null } = {
  set: null,
};

function enter(frame: unknown): void {
  state.saved.push(state.frame);
  state.frame = frame instanceof Map ? frame : EMPTY;
}

function leave(): void {
  state.frame = state.saved.pop() ?? EMPTY;
}

function inFrame<R>(frame: Frame, run: () => R): R {
  enter(frame);
  try {
    return run();
  } finally {
    leave();
  }
}

function watch(): void {
  if (state.isWatching) return;
  const native = Reflect.get(globalThis, "__nativium") as Host | undefined;
  const set = native?.setPromiseJobCallbacks ?? promiseJobHost.set;
  if (set?.(() => state.frame, enter, leave) !== true) return;
  state.isWatching = true;
  const microtask: unknown = Reflect.get(globalThis, "queueMicrotask");
  if (typeof microtask !== "function") return;
  Reflect.defineProperty(globalThis, "queueMicrotask", {
    value: function queueMicrotask(callback: unknown): void {
      const { frame } = state;
      if (typeof callback !== "function") {
        Reflect.apply(microtask, globalThis, [callback]);
        return;
      }
      const run = held(callback as () => unknown);
      Reflect.apply(microtask, globalThis, [
        () => {
          inFrame(frame, () => {
            Reflect.apply(run, undefined, []);
          });
        },
      ]);
    },
    writable: true,
    configurable: true,
  });
}

export class JobVariable<T> {
  get(): T | undefined {
    return state.frame.get(this) as T | undefined;
  }

  run<R>(value: T, run: () => R): R {
    watch();
    return inFrame(new Map(state.frame).set(this, value), run);
  }
}
