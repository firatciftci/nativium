import type { WebModule } from "@nativium/core/native";
import type { Lab } from "./lab.native.ts";
import { Probe } from "./device.web.ts";

type Emitters = {
  asked: Set<(label: string) => unknown>;
  interrupted: Set<() => unknown>;
  noted: Set<(note: string) => unknown>;
  measured: Set<(level: number) => unknown>;
};

const emitters: Emitters = {
  asked: new Set(),
  interrupted: new Set(),
  noted: new Set(),
  measured: new Set(),
};

const burst = { took: 0 };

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
  keep: async (name, text, ms) => {
    if (ms === 0) localStorage.setItem(name, text);
    else setTimeout(() => localStorage.setItem(name, text), ms);
  },
  kept: (name) => localStorage.getItem(name) ?? "",
  stay: (ms) => {
    const end = performance.now() + ms;
    while (performance.now() < end);
  },
  isTransient: () => false,
  ask: (label, values, data) => {
    const before = sum(data);
    let answer = "nobody";
    for (const ask of emitters.asked) answer = String(ask(label));
    return { label, answer, total: sum(values), before, after: sum(data) };
  },
  relay: (label, reply) => reply(label),
  refuse: (reason) => {
    throw new DOMException(reason, "NotAllowedError");
  },
  overtake: () => {
    for (const label of ["1", "2", "3"])
      for (const note of emitters.noted) note(label);
    for (const ask of emitters.asked) ask("4");
  },
  interrupt: () => {
    setTimeout(() => {
      for (const interrupt of emitters.interrupted) interrupt();
    }, 0);
  },
  burst: () => {
    setTimeout(() => {
      const start = performance.now();
      for (const note of emitters.noted) note("first");
      for (const level of [1, 2, 3])
        for (const measure of emitters.measured) measure(level);
      for (const note of emitters.noted) note("last");
      burst.took = performance.now() - start;
      for (const interrupt of emitters.interrupted) interrupt();
    }, 0);
  },
  held: () => burst.took,
  observe: (type, emit) => {
    const listeners: Set<(detail: never) => unknown> = emitters[type];
    listeners.add(emit);
    return () => listeners.delete(emit);
  },
} satisfies WebModule<Lab>;
