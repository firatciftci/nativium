import type { WebModule } from "@nativium/core/native";
import type { Lab } from "./lab.native.ts";
import { Probe } from "./device.web.ts";

const askers = new Set<(label: string) => unknown>();
const interrupters = new Set<() => unknown>();

function sum(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

export default {
  spawn: (label) => new Probe(label),
  weigh: (probes) => {
    let total = 0;
    for (const probe of probes) total += probe.hits;
    return total;
  },
  finish: async (label, ms) =>
    new Promise((resolve) => setTimeout(resolve, ms, label)),
  trickle: (label, ms) =>
    new ReadableStream({
      pull: async (controller) => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        controller.enqueue(label);
      },
    }),
  ask: (label, values, data) => {
    const before = sum(data);
    let answer = "nobody";
    for (const ask of askers) answer = String(ask(label));
    return { label, answer, total: sum(values), before, after: sum(data) };
  },
  interrupt: () => {
    setTimeout(() => {
      for (const interrupt of interrupters) interrupt();
    }, 0);
  },
  observe: (type, emit) => {
    const listeners: Set<(detail: never) => unknown> =
      type === "asked" ? askers : interrupters;
    listeners.add(emit);
    return () => listeners.delete(emit);
  },
} satisfies WebModule<Lab>;
