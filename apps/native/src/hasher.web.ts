import type { WebModule } from "@nativium/core/native";
import type { Hasher } from "./hasher.native.ts";

const listeners = new Set<(detail: { done: number }) => void>();
const raised: Array<number> = [];
const offers = new Set<(values: Array<number>) => unknown>();

export default {
  get thread() {
    return "WorkerGlobalScope" in globalThis ? "worker" : "main";
  },
  sum: (values) => {
    let total = 0;
    for (const value of values) total += value;
    return total;
  },
  digest: async (data) => {
    let hash = 0x81_1c_9d_c5;
    const half = Math.ceil(data.length / 2);
    for (const [index, byte] of data.entries()) {
      hash = Math.imul(hash ^ byte, 0x01_00_01_93) >>> 0;
      if (index + 1 === half || index + 1 === data.length)
        for (const emit of listeners) emit({ done: index + 1 });
    }
    return hash.toString(16).padStart(8, "0");
  },
  offer: (values) => {
    let answer: Array<number> = [];
    for (const offer of offers) answer = offer(values) as Array<number>;
    return answer.toReversed();
  },
  overtake: () => {
    raised.push(1, 2);
    for (let done = raised.shift(); done != null; done = raised.shift())
      for (const emit of listeners) emit({ done });
    for (const emit of listeners) emit({ done: 3 });
  },
  observe: (type, emit) => {
    const set: Set<(detail: never) => unknown> =
      type === "offered" ? offers : listeners;
    set.add(emit);
    return () => set.delete(emit);
  },
} satisfies WebModule<Hasher>;
