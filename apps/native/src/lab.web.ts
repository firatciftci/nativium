import type { WebModule } from "@nativium/core/native";
import type { Lab } from "./lab.native.ts";
import { Probe } from "./device.web.ts";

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
} satisfies WebModule<Lab>;
