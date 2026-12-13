import type { WebModule } from "@nativium/svelte/native";
import type { Lab } from "./lab.native.ts";
import { Probe } from "./device.web.ts";

export default {
  spawn: (label) => new Probe(label),
  weigh: (probes) => {
    let total = 0;
    for (const probe of probes) total += probe.hits;
    return total;
  },
} satisfies WebModule<Lab>;
