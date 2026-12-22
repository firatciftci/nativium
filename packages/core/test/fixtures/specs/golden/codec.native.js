import type { Event } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";

export interface Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Sample {
  r: string;
  w: Array<number>;
  x: Quaternion | null;
  value: boolean;
}

export interface Codec {
  echo(sample: Sample): Sample;
  mix(r: number, w: string, value: Quaternion): Promise<Quaternion>;
  sampled: Event<Sample>;
}

export default defineModule<Codec>("Codec", {
  ios: "CodecModule",
  android: "CodecModule",
}, desc$());

function e$Quaternion(w, v) { w.f64(v["x"]); w.f64(v["y"]); w.f64(v["z"]); w.f64(v["w"]); }
function d$Quaternion(r) { const o = {}; o["x"] = r.f64(); o["y"] = r.f64(); o["z"] = r.f64(); o["w"] = r.f64(); return o; }
function e$Sample(w, v) { w.str(v["r"]); w.arr(v["w"], (w, x1) => { w.f64(x1); }); w.opt(v["x"], (w, x2) => { e$Quaternion(w, x2); }); w.bool(v["value"]); }
function d$Sample(r) { const o = {}; o["r"] = r.str(); o["w"] = r.arr((r) => r.f64()); o["x"] = r.opt((r) => d$Quaternion(r), null); o["value"] = r.bool(); return o; }
function desc$() {
  return { name: "Codec", hash: "f3a3adef4ab1f16b", isDev: true, permissions: [], types: {"enums":{},"records":{"Quaternion":[{"name":"x","type":{"kind":"number"}},{"name":"y","type":{"kind":"number"}},{"name":"z","type":{"kind":"number"}},{"name":"w","type":{"kind":"number"}}],"Sample":[{"name":"r","type":{"kind":"string"}},{"name":"w","type":{"kind":"array","item":{"kind":"number"}}},{"name":"x","type":{"kind":"optional","inner":{"kind":"record","name":"Quaternion"},"isNull":true}},{"name":"value","type":{"kind":"boolean"}}]},"unions":{}}, slots: [
  {"k":"f","name":"echo","async":false,"params":[{"name":"sample","type":{"kind":"record","name":"Sample"},"optional":false}],"returns":{"kind":"record","name":"Sample"},"requires":[], make: (n, id) => { const h = n.h; return (a0) => { try { const w = n.w(); e$Sample(w, a0); n.sent(w); return n.read(h.nativeCall(id), (r) => d$Sample(r)); } catch (x) { n.fail(x, id, [a0]); } }; } },
  {"k":"f","name":"mix","async":true,"params":[{"name":"r","type":{"kind":"number"},"optional":false},{"name":"w","type":{"kind":"string"},"optional":false},{"name":"value","type":{"kind":"record","name":"Quaternion"},"optional":false}],"returns":{"kind":"record","name":"Quaternion"},"requires":[], make: (n, id) => { const h = n.h; return (a0, a1, a2) => n.async((c) => { try { const w = n.w(); e$Quaternion(w, a2); n.sent(w); h.nativeCall(id, c, a0, a1); } catch (x) { n.fail(x, id, [a0, a1, a2]); } }, (v) => n.decode(v, (r) => d$Quaternion(r))); } },
  {"k":"e","name":"sampled","detail":{"kind":"record","name":"Sample"},"result":{"kind":"void"}, ...{ decode: (r) => d$Sample(r) } }
] };
}
