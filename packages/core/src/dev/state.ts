import type { Log, Op } from "./protocol.ts";

export type Clock = {
  readonly isPaused: boolean;
  readonly offset: number;
  now: () => number;
  pause: () => void;
  resume: () => void;
  advance: (milliseconds: number) => void;
};

export type DevState = {
  logs: Array<Log>;
  hot: Array<string>;
  clock: Clock;
  drive?: (op: Op, args: Array<string>) => Promise<unknown>;
  inspect: (session: number, message: string | undefined) => void;
  hotContext?: (url: string) => unknown;
  waiting: Array<() => void> | null;
};

type DevGlobal = typeof globalThis & { __nativium_dev?: DevState };

export function isDevelopment(): boolean {
  return (globalThis as DevGlobal).__nativium_dev != null;
}

export function devState(): DevState {
  const state = (globalThis as DevGlobal).__nativium_dev;
  if (state == null) throw new Error("the dev client is not running");
  return state;
}

export function afterEntry(run: () => void): void {
  const waiting = (globalThis as DevGlobal).__nativium_dev?.waiting;
  if (waiting == null) run();
  else waiting.push(run);
}

export function setDevState(state: DevState): void {
  Object.assign(globalThis, { __nativium_dev: state });
}
