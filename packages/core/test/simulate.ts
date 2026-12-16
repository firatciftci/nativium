import type { Clock, Timer, TimerHeap } from "@sinonjs/fake-timers";
import { withGlobal } from "@sinonjs/fake-timers";
import { createHash, webcrypto } from "node:crypto";
import process from "node:process";
import { expect } from "vitest";
import { onFlush } from "#renderer";
import { Crypto } from "#web/crypto";
import { clock as performanceClock } from "#web/performance";
import { routeStringTimers } from "#web/scheduling";

export type Simulation = {
  seed: number;
  advance: (milliseconds: number) => Promise<void>;
  until: <T>(promise: Promise<T>) => Promise<T>;
};
type Scenario = (simulation: Simulation) => Promise<void> | void;
type Method = (...args: Array<unknown>) => unknown;
type Ids = { nodes: Map<number, number>; sheets: Map<number, number> };

const MASK = (1n << 64n) - 1n;
const START = Date.UTC(2026, 0, 1);
const PERFORMANCE_START = 1000;
const STEPS = 10_000;
const NONE = 0xff_ff_ff_ff;
const DESTROY = 13;
const ARGUMENTS =
  "- is is i i iii i is iss is in hs h i inn s s is hsi ii ii is is S iss innn ii inS".split(
    " ",
  );
const CRYPTOS = new Set<object>([
  Object.getPrototypeOf(webcrypto) as object,
  Crypto.prototype,
]);

class SplitMix64 {
  state: bigint;

  constructor(seed: number) {
    this.state = BigInt(seed) & MASK;
  }

  next(): bigint {
    this.state = (this.state + 0x9e_37_79_b9_7f_4a_7c_15n) & MASK;
    let mixed = this.state;
    mixed = ((mixed ^ (mixed >> 30n)) * 0xbf_58_47_6d_1c_e4_e5_b9n) & MASK;
    mixed = ((mixed ^ (mixed >> 27n)) * 0x94_d0_49_bb_13_31_11_ebn) & MASK;
    return mixed ^ (mixed >> 31n);
  }

  float(): number {
    return Number(this.next() >> 11n) / 2 ** 53;
  }

  uint32(): number {
    return Number(this.next() >> 32n);
  }

  fill(view: ArrayBufferView): void {
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    for (const index of bytes.keys()) bytes[index] = this.uint32() & 0xff;
  }
}

function seedTies(clock: Clock, random: SplitMix64): void {
  const ranks = new Map<number, Map<number, number>>();
  const rankOf = (timer: Timer): number => {
    const callAt = timer.callAt ?? clock.now;
    for (const at of ranks.keys()) if (at < clock.now) ranks.delete(at);
    const byStart = ranks.get(callAt) ?? new Map<number, number>();
    const rank = byStart.get(clock.now) ?? random.uint32();
    byStart.set(clock.now, rank);
    ranks.set(callAt, byStart);
    return rank;
  };
  const seeded = (heap: TimerHeap | undefined): TimerHeap | undefined => {
    if (heap == null) return heap;
    const push = heap.push.bind(heap);
    heap.push = (timer) => {
      timer.order = rankOf(timer);
      push(timer);
    };
    return heap;
  };
  let current = seeded(clock.timerHeap);
  Object.defineProperty(clock, "timerHeap", {
    configurable: true,
    get: () => current,
    set: (heap: TimerHeap | undefined) => {
      current = seeded(heap);
    },
  });
}

function replace(
  restores: Array<() => void>,
  target: object,
  name: string,
  make: (original: Method) => Method,
): void {
  const descriptor = Object.getOwnPropertyDescriptor(target, name);
  const original: unknown = descriptor?.value;
  if (descriptor == null || typeof original !== "function") return;
  Object.defineProperty(target, name, {
    ...descriptor,
    value: make(original as Method),
  });
  restores.push(() => Object.defineProperty(target, name, descriptor));
}

function uuid(random: SplitMix64): string {
  const bytes = new Uint8Array(16);
  random.fill(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function seedEntropy(random: SplitMix64): () => void {
  const restores: Array<() => void> = [];
  replace(restores, Math, "random", () => random.float.bind(random));
  for (const prototype of CRYPTOS) {
    replace(
      restores,
      prototype,
      "getRandomValues",
      (original) =>
        function getRandomValues(this: unknown, ...args: Array<unknown>) {
          const result = Reflect.apply(original, this, args);
          if (ArrayBuffer.isView(result)) random.fill(result);
          return result;
        },
    );
    replace(
      restores,
      prototype,
      "randomUUID",
      (original) =>
        function randomUUID(this: unknown) {
          Reflect.apply(original, this, []);
          return uuid(random);
        },
    );
  }
  return () => {
    for (const restore of restores.toReversed()) restore();
  };
}

function canonical(ids: Map<number, number>, id: number): string {
  if (id === NONE) return "-";
  const index = ids.get(id) ?? ids.size;
  ids.set(id, index);
  return `#${index}`;
}

function describe(
  kinds: string,
  args: Array<number>,
  strings: ReadonlyArray<string>,
  ids: Ids,
): Array<string> {
  return [...kinds].map((kind, index) => {
    const word = args[index] ?? 0;
    switch (kind) {
      case "i": {
        return canonical(ids.nodes, word);
      }
      case "h": {
        return canonical(ids.sheets, word);
      }
      case "n": {
        return String(word);
      }
      case "S": {
        return JSON.stringify(
          (strings[word] ?? "").replaceAll(/\d+/g, (id) =>
            canonical(ids.nodes, Number(id)),
          ),
        );
      }
      default: {
        return JSON.stringify(strings[word] ?? "");
      }
    }
  });
}

function recordFlushes(update: (text: string) => void): () => void {
  const ids: Ids = { nodes: new Map(), sheets: new Map() };
  return onFlush((_flushed, words, strings) => {
    const lines: Array<string> = [];
    for (let at = 0; at < words.length;) {
      const code = words[at] ?? 0;
      const kinds = ARGUMENTS[code];
      if (kinds == null || kinds === "-")
        throw new Error(`the simulation hash doesn't know op ${code}`);
      const args = [...words.subarray(at + 1, at + 1 + kinds.length)];
      at += 1 + kinds.length;
      if (code !== DESTROY)
        lines.push([code, ...describe(kinds, args, strings, ids)].join(" "));
    }
    if (lines.length > 0) update(`${lines.join("\n")}\n|\n`);
  });
}

function withSeed(error: unknown, seed: number): unknown {
  const note = `replay with NATIVIUM_SEED=${seed}`;
  if (!(error instanceof Error)) return new Error(`${String(error)}\n${note}`);
  error.message = `${error.message}\n${note}`;
  return error;
}

async function until<T>(clock: Clock, promise: Promise<T>): Promise<T> {
  const state = { isSettled: false };
  const outcome = (async (): Promise<{ value: T } | { error: unknown }> => {
    try {
      return { value: await promise };
    } catch (error) {
      return { error };
    } finally {
      state.isSettled = true;
    }
  })();
  await clock.tickAsync(0);
  for (let step = 0; !state.isSettled; step++) {
    if (clock.countTimers() === 0)
      throw new Error("the simulation went idle before the promise settled");
    if (step === STEPS)
      throw new Error(`the promise didn't settle within ${STEPS} timers`);
    await clock.nextAsync();
  }
  const result = await outcome;
  if ("error" in result) throw result.error;
  return result.value;
}

export async function trace(seed: number, scenario: Scenario): Promise<string> {
  const random = new SplitMix64(seed);
  const hash = createHash("sha256");
  const stopRecording = recordFlushes((text) => hash.update(text));
  routeStringTimers();
  const clock = withGlobal(globalThis).install({
    now: START,
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "setImmediate",
      "clearImmediate",
      "Date",
    ],
    loopLimit: STEPS,
  });
  seedTies(clock, random);
  const { source, base } = performanceClock;
  performanceClock.source = {
    now: () => base + PERFORMANCE_START + clock.now - START,
  };
  const restoreEntropy = seedEntropy(random);
  try {
    await scenario({
      seed,
      advance: async (milliseconds) => {
        await clock.tickAsync(milliseconds);
      },
      until: async (promise) => until(clock, promise),
    });
    await clock.tickAsync(0);
  } catch (error) {
    throw withSeed(error, seed);
  } finally {
    restoreEntropy();
    performanceClock.source = source;
    clock.uninstall();
    stopRecording();
  }
  hash.update(random.state.toString());
  return hash.digest("hex");
}

export async function simulate(
  seeds: number | ReadonlyArray<number>,
  scenario: Scenario,
): Promise<void> {
  const forced = process.env.NATIVIUM_SEED;
  const list =
    forced != null && forced !== ""
      ? [Number(forced)]
      : typeof seeds === "number"
        ? [seeds]
        : seeds;
  for (const seed of list) {
    if (!Number.isSafeInteger(seed))
      throw new TypeError(`a simulation seed must be an integer, not ${seed}`);
    await trace(seed, scenario);
  }
}

export function seeds(count: number): Array<number> {
  return Array.from({ length: count }, (_, index) => index + 1);
}

export async function expectReplay(
  seed: number,
  scenario: Scenario,
): Promise<string> {
  const first = await trace(seed, scenario);
  expect(await trace(seed, scenario)).toBe(first);
  return first;
}
