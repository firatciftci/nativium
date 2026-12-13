import type { WebModule } from "@nativium/svelte/native";
import type { Hasher } from "./hasher.native.ts";

const listeners = new Set<(detail: { done: number }) => void>();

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
  observe: (_type, emit) => {
    listeners.add(emit);
    return () => listeners.delete(emit);
  },
} satisfies WebModule<Hasher>;
