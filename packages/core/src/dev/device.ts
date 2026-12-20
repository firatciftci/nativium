import { host } from "#host";
import { FAMILY_REPORTER } from "#native/linked";
import { beforeActivation, isPrerendering } from "#web/prerender";
import type { Log, Message, Platform } from "./protocol.ts";
import type { Clock, DevState } from "./state.ts";
import { APP_NOT_STARTED, AUTH_REPORTER } from "./protocol.ts";
import { setDevState } from "./state.ts";

type Timer = { due: number; callback: () => void; handle?: unknown };

const native = host();
const realSetTimeout = setTimeout;
const realClearTimeout = clearTimeout;
const realNow = performance.now.bind(performance);

export function send(message: Message): void {
  native.send?.(JSON.stringify(message));
}

function format(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

const logs: Array<Log> = [];

export function record(
  level: string,
  values: Array<unknown>,
  isUncaught = false,
): void {
  const log: Log = {
    level,
    text: values.map((value) => format(value)).join(" "),
    time: Date.now(),
  };
  if (isUncaught) log.isUncaught = true;
  logs.push(log);
  if (logs.length > 500) logs.shift();
  send({ channel: "log", log });
}

Reflect.set(globalThis, FAMILY_REPORTER, (name: string) =>
  send({ channel: "family", name }),
);
Reflect.set(globalThis, AUTH_REPORTER, (callback: string) =>
  send({ channel: "auth", callback }),
);

const UNCAUGHT = new Set<unknown>(["Uncaught", "Uncaught (in promise)"]);

for (const level of ["log", "info", "warn", "error", "debug"]) {
  const original = Reflect.get(console, level) as
    | ((...values: Array<unknown>) => void)
    | undefined;
  Reflect.set(console, level, (...values: Array<unknown>) => {
    original?.(...values);
    record(level, values, level === "error" && UNCAUGHT.has(values[0]));
  });
}

class VirtualClock implements Clock {
  private pausedAt = 0;
  private nextId = 0;
  private readonly timers = new Map<number, Timer>();
  isPaused = false;
  offset = 0;

  private arm(id: number): void {
    const timer = this.timers.get(id);
    if (timer == null) return;
    timer.handle = realSetTimeout(
      () => {
        this.timers.delete(id);
        timer.callback();
      },
      Math.max(0, timer.due - this.now()),
    );
  }

  now(): number {
    return this.isPaused ? this.pausedAt : realNow() + this.offset;
  }

  schedule(callback: () => void, delay: number): number {
    const id = ++this.nextId;
    this.timers.set(id, { due: this.now() + Math.max(0, delay), callback });
    if (!this.isPaused) this.arm(id);
    return id;
  }

  cancel(id: number): void {
    const timer = this.timers.get(id);
    if (timer == null) return;
    realClearTimeout(timer.handle as number);
    this.timers.delete(id);
  }

  pause(): void {
    if (this.isPaused) return;
    this.pausedAt = this.now();
    this.isPaused = true;
    for (const timer of this.timers.values())
      realClearTimeout(timer.handle as number);
  }

  resume(): void {
    if (!this.isPaused) return;
    this.offset = this.pausedAt - realNow();
    this.isPaused = false;
    for (const id of this.timers.keys()) this.arm(id);
  }

  advance(milliseconds: number): void {
    this.pause();
    const target = this.pausedAt + milliseconds;
    for (;;) {
      let next: [number, Timer] | null = null;
      for (const entry of this.timers) {
        if (
          entry[1].due <= target &&
          (next == null || entry[1].due < next[1].due)
        )
          next = entry;
      }
      if (next == null) break;
      this.pausedAt = next[1].due;
      this.timers.delete(next[0]);
      next[1].callback();
    }
    this.pausedAt = target;
  }
}

const clock = new VirtualClock();
const intervals = new Map<number, number>();
const inspections: Array<[number, string | undefined]> = [];

export const state: DevState = {
  logs,
  hot: [],
  clock,
  waiting: [],
  inspect: (session, message) => {
    inspections.push([session, message]);
  },
};

export function inspectWith(inspect: DevState["inspect"]): void {
  state.inspect = inspect;
  for (const [session, message] of inspections.splice(0))
    inspect(session, message);
}
setDevState(state);
performance.now = () => clock.now();
Object.assign(globalThis, {
  setTimeout: (
    callback: (...args: Array<unknown>) => void,
    delay = 0,
    ...args: Array<unknown>
  ) => clock.schedule(() => callback(...args), delay),
  clearTimeout: (id: number) => {
    clock.cancel(id);
  },
  setInterval: (
    callback: (...args: Array<unknown>) => void,
    delay = 0,
    ...args: Array<unknown>
  ) => {
    const id = clock.schedule(function tick() {
      intervals.set(id, clock.schedule(tick, delay));
      callback(...args);
    }, delay);
    intervals.set(id, id);
    return id;
  },
  clearInterval: (id: number) => {
    clock.cancel(intervals.get(id) ?? id);
    intervals.delete(id);
  },
});

async function run(
  message: Extract<Message, { channel: "drive" }>,
): Promise<void> {
  try {
    if (state.drive == null) throw new Error(APP_NOT_STARTED);
    const value = await state.drive(message.op, message.args);
    send({ channel: "result", id: message.id, value });
  } catch (error) {
    send({
      channel: "result",
      id: message.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export function listen(
  receive: (message: Message) => void,
  modules?: Array<string>,
): void {
  native.receive = (text) => {
    const message = JSON.parse(text) as Message;
    if (message.channel === "drive") void run(message);
    else if (message.channel === "inspect")
      state.inspect(message.session, message.message);
    else receive(message);
  };
  const platform = (native.platform ?? "headless") as Platform;
  send({
    channel: "hello",
    role: "device",
    device: {
      platform,
      name: native.name ?? platform,
      ...(native.app != null && { app: native.app }),
      ...(isPrerendering() && { isPrerendering: true }),
    },
    ...(modules != null && { modules }),
  });
  beforeActivation(() => {
    send({ channel: "activated" });
  });
}
