import type { TaskPriority } from "./events.ts";
import { held } from "./callback-realms.ts";
import { runClassicScript } from "./classic-script.ts";
import { hasTrustedTypesEval, isAllowedEval, policyState } from "./csp.ts";
import { AbortSignal, onAbort, taskPriority, TaskSignal } from "./events.ts";
import { idl } from "./idl.ts";
import { JobVariable } from "./job-context.ts";
import { trustedString, trustedValueOf } from "./trusted-types.ts";

type State = {
  priority: TaskPriority | TaskSignal;
  signal: AbortSignal | null;
};
type Entry = { rank: () => number; run: () => void };
type Timer = (handler: () => void, timeout?: number) => number;

const RANKS: Record<TaskPriority, number> = {
  "user-blocking": 0,
  "user-visible": 2,
  background: 4,
};
const TIMER_RANK = 3;
const queue: Array<Entry> = [];
const nativeSetTimeout: Timer = Reflect.get(globalThis, "setTimeout");
const nativeClearTimeout: (id?: number) => void = Reflect.get(
  globalThis,
  "clearTimeout",
);
const task = new JobVariable<State | null>();
const loop = { isScheduled: false };

function rankOf(source: TaskPriority | TaskSignal): number {
  return RANKS[typeof source === "string" ? source : source.priority];
}

function runNext(): void {
  let best = -1;
  let bestRank = Infinity;
  for (const [index, entry] of queue.entries()) {
    const rank = entry.rank();
    if (rank >= bestRank) continue;
    best = index;
    bestRank = rank;
  }
  const [entry] = best < 0 ? [] : queue.splice(best, 1);
  if (entry == null) return;
  task.run(null, entry.run);
}

function schedule(): void {
  if (loop.isScheduled || queue.length === 0) return;
  loop.isScheduled = true;
  nativeSetTimeout(() => {
    loop.isScheduled = false;
    try {
      runNext();
    } finally {
      schedule();
    }
  }, 0);
}

function enqueue(entry: Entry): void {
  queue.push(entry);
  schedule();
}

function remove(entry: Entry): void {
  const index = queue.indexOf(entry);
  if (index !== -1) queue.splice(index, 1);
}

function settle(
  state: State,
  result: unknown,
  resolve: (value: unknown) => void,
  reject: (reason: unknown) => void,
): void {
  if (
    typeof result !== "function" &&
    (typeof result !== "object" || result === null)
  ) {
    resolve(result);
    return;
  }
  const then: unknown = Reflect.get(result, "then");
  if (typeof then !== "function") {
    resolve(result);
    return;
  }
  queueMicrotask(() => {
    task.run(state, () => {
      try {
        Reflect.apply(then, result, [resolve, reject]);
      } catch (error) {
        reject(error);
      }
    });
  });
}

function scriptURL(): string {
  const location: unknown = Reflect.get(globalThis, "location");
  return location == null ? "" : String(location);
}

function stringHandler(
  name: "setTimeout" | "setInterval",
  handler: unknown,
): { source: string; isBlocked: boolean } {
  const owner = "document" in globalThis ? "Window" : "WorkerGlobalScope";
  const source = trustedString(
    "TrustedScript",
    handler,
    String(handler),
    `${owner} ${name}`,
    `Failed to execute '${name}' on '${owner}': `,
  );
  const isTrusted = trustedValueOf(handler, "TrustedScript") != null;
  const list = policyState.current();
  const isBlocked =
    !(isTrusted && hasTrustedTypesEval(list)) && !isAllowedEval(list, source);
  return { source, isBlocked };
}

const NESTING_LIMIT = 5;
const CLAMP = 4;
const timers = new Map<number, { native: number; pending: Set<Entry> }>();
const nesting = { level: 0, lastId: 0 };

function routeTimers(): void {
  const nativeTimeout: unknown = Reflect.get(globalThis, "setTimeout");
  const nativeClear: unknown = Reflect.get(globalThis, "clearTimeout");
  if (typeof nativeTimeout !== "function" || typeof nativeClear !== "function")
    return;
  for (const name of ["setTimeout", "setInterval"] as const) {
    const routed = {
      [name](handler: unknown, ...rest: Array<unknown>): number {
        const code =
          typeof handler === "function" ? null : stringHandler(name, handler);
        const [timeout, ...args] = rest;
        const callback =
          code == null
            ? (handler as (...values: Array<unknown>) => void)
            : () => {
                if (!code.isBlocked) runClassicScript(code.source, scriptURL());
              };
        const isRepeating = name === "setInterval" && code?.isBlocked !== true;
        const id = ++nesting.lastId;
        const timer = { native: 0, pending: new Set<Entry>() };
        timers.set(id, timer);
        const arm = (level: number): void => {
          const wanted = Number(timeout);
          const isShort = Number.isNaN(wanted) || wanted < CLAMP;
          const delay = isShort && level > NESTING_LIMIT ? CLAMP : timeout;
          timer.native = Reflect.apply(nativeTimeout, globalThis, [
            () => {
              const entry: Entry = {
                rank: () => TIMER_RANK,
                run: () => {
                  timer.pending.delete(entry);
                  if (!isRepeating) timers.delete(id);
                  const outer = nesting.level;
                  nesting.level = level + 1;
                  try {
                    Reflect.apply(callback, globalThis, args);
                  } finally {
                    nesting.level = outer;
                    if (isRepeating && timers.get(id) === timer) arm(level + 1);
                  }
                },
              };
              timer.pending.add(entry);
              queue.push(entry);
              try {
                runNext();
              } finally {
                schedule();
              }
            },
            delay,
          ]) as number;
        };
        arm(nesting.level);
        return id;
      },
    }[name];
    Object.defineProperty(globalThis, name, {
      value: routed,
      writable: true,
      configurable: true,
    });
  }
  for (const name of ["clearTimeout", "clearInterval"] as const) {
    const routed = {
      [name](id?: unknown): void {
        const timer = timers.get(Number(id));
        if (timer == null) return;
        timers.delete(Number(id));
        Reflect.apply(nativeClear, globalThis, [timer.native]);
        for (const entry of timer.pending) remove(entry);
      },
    }[name];
    Object.defineProperty(globalThis, name, {
      value: routed,
      writable: true,
      configurable: true,
    });
  }
}

const SCHEDULER = Symbol("Scheduler");
const METHOD = "Failed to execute 'postTask' on 'Scheduler': ";
const OPTIONS = `${METHOD}Failed to read the '`;

function delayOf(value: unknown): number {
  const delay = Number(value);
  if (Number.isNaN(delay) || !Number.isFinite(delay))
    throw new TypeError(
      `${OPTIONS}delay' property from 'SchedulerPostTaskOptions': Value is not of type 'unsigned long long'.`,
    );
  if (delay < 0)
    throw new TypeError(
      `${OPTIONS}delay' property from 'SchedulerPostTaskOptions': Value is outside the 'unsigned long long' value range.`,
    );
  return Math.trunc(delay);
}

function post(
  callback: unknown,
  options: { delay?: unknown; priority?: unknown; signal?: unknown },
): PromiseLike<unknown> {
  if (typeof callback !== "function")
    throw new TypeError(`${METHOD}parameter 1 is not of type 'Function'.`);
  const delay = options.delay === undefined ? 0 : delayOf(options.delay);
  const fixed =
    options.priority === undefined
      ? null
      : taskPriority(
          options.priority,
          `${OPTIONS}priority' property from 'SchedulerPostTaskOptions': `,
        );
  const { signal } = options;
  if (signal != null && !(signal instanceof AbortSignal))
    throw new TypeError(
      `${OPTIONS}signal' property from 'SchedulerPostTaskOptions': Failed to convert value to 'AbortSignal'.`,
    );
  if (signal?.aborted === true) return Promise.reject(signal.reason);
  const run = held(callback as () => unknown);
  const source =
    fixed ?? (signal instanceof TaskSignal ? signal : "user-visible");
  const state: State = { priority: source, signal: signal ?? null };
  return new Promise((resolve, reject) => {
    let timer: number | null = null;
    let detach: (() => void) | null = null;
    const entry: Entry = {
      rank: () => rankOf(source) + 1,
      run: () => {
        task.run(state, () => {
          try {
            settle(state, Reflect.apply(run, undefined, []), resolve, reject);
          } catch (error) {
            reject(error);
          }
        });
        detach?.();
      },
    };
    if (signal != null)
      detach = onAbort(signal, () => {
        if (timer != null) nativeClearTimeout(timer);
        remove(entry);
        reject(signal.reason);
      });
    if (delay === 0) enqueue(entry);
    else
      timer = nativeSetTimeout(() => {
        timer = null;
        enqueue(entry);
      }, delay);
  });
}

export class Scheduler {
  constructor(token?: symbol) {
    if (token !== SCHEDULER)
      throw new TypeError(
        "Failed to construct 'Scheduler': Illegal constructor",
      );
  }

  postTask(
    callback: unknown,
    options: { delay?: unknown; priority?: unknown; signal?: unknown } = {},
  ): PromiseLike<unknown> {
    try {
      if (!(this instanceof Scheduler))
        throw new TypeError(`${METHOD}Illegal invocation`);
      if (arguments.length === 0)
        throw new TypeError(
          `${METHOD}1 argument required, but only 0 present.`,
        );
      return post(callback, options);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  yield(): PromiseLike<void> {
    if (!(this instanceof Scheduler))
      return Promise.reject(
        new TypeError(
          "Failed to execute 'yield' on 'Scheduler': Illegal invocation",
        ),
      );
    const state = task.get();
    const source = state?.priority ?? "user-visible";
    const signal = state?.signal ?? null;
    if (signal?.aborted === true) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      let detach: (() => void) | null = null;
      const entry: Entry = {
        rank: () => rankOf(source),
        run: () => {
          detach?.();
          resolve();
        },
      };
      if (signal != null)
        detach = onAbort(signal, () => {
          remove(entry);
          reject(signal.reason);
        });
      enqueue(entry);
    });
  }
}

idl(Scheduler);

const stringTimers = { isRouted: false };

export function routeStringTimers(): void {
  if (stringTimers.isRouted) return;
  stringTimers.isRouted = true;
  for (const name of ["setTimeout", "setInterval"] as const) {
    const native: unknown = Reflect.get(globalThis, name);
    if (typeof native !== "function") continue;
    const routed = {
      [name](handler: unknown, ...rest: Array<unknown>): unknown {
        if (typeof handler === "function")
          return Reflect.apply(native, globalThis, [handler, ...rest]);
        const code = stringHandler(name, handler);
        return Reflect.apply(native, globalThis, [
          () => {
            if (!code.isBlocked) runClassicScript(code.source, scriptURL());
          },
          rest[0],
        ]);
      },
    }[name];
    Object.defineProperty(globalThis, name, {
      value: routed,
      writable: true,
      configurable: true,
    });
  }
}

export function installScheduler(isRouted: boolean): Scheduler {
  if (isRouted) routeTimers();
  else routeStringTimers();
  return new Scheduler(SCHEDULER);
}
