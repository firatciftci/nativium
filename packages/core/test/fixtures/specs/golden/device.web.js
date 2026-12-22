import * as web$ from "./device.web.ts";
import type { Event, Int } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";

export type ImpactStyle = "light" | "medium" | "heavy";

/** The device's model, haptics, and battery. */
export interface Device {
  /** Plays one haptic impact. */
  haptic(style: ImpactStyle): void;
  /** The device's model name. */
  model(): string;
  /** The battery level, from 0 to 1. */
  battery(): Promise<number>;
  /** Fires once a second while something listens. */
  tick: Event<{ count: Int }>;
}

export default defineModule<Device>("Device", {
  ios: "DeviceModule",
  android: "DeviceModule",
  web: web$,
}, desc$());

const ImpactStyle$ = ["light","medium","heavy"];
function e$DeviceTickDetail(w, v) { w.i32(v["count"]); }
function d$DeviceTickDetail(r) { const o = {}; o["count"] = r.i32(); return o; }
function desc$() {
  return { name: "Device", hash: "402cc1d24cd78180", isDev: true, permissions: [], types: {"enums":{"ImpactStyle":["light","medium","heavy"]},"records":{"DeviceTickDetail":[{"name":"count","type":{"kind":"int"}}]},"unions":{}}, slots: [
  {"k":"f","name":"haptic","async":false,"params":[{"name":"style","type":{"kind":"enum","name":"ImpactStyle"},"optional":false}],"returns":{"kind":"void"},"requires":[],"checks":[0], make: (n, id) => { const h = n.h; return (a0) => { try { return void h.nativeCall(id, n.index(ImpactStyle$, a0)); } catch (x) { n.fail(x, id, [a0]); } }; } },
  {"k":"f","name":"model","async":false,"params":[],"returns":{"kind":"string"},"requires":[], make: (n, id) => { const h = n.h; return () => { return h.nativeCall(id); }; } },
  {"k":"f","name":"battery","async":true,"params":[],"returns":{"kind":"number"},"requires":[], make: (n, id) => { const h = n.h; return () => n.async((c) => { h.nativeCall(id, c); }, null); } },
  {"k":"e","name":"tick","detail":{"kind":"record","name":"DeviceTickDetail"},"result":{"kind":"void"}, ...{ decode: (r) => d$DeviceTickDetail(r) } }
] };
}
