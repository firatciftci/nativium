import type { Event, Int } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";

export interface Digest {
  hex: string;
  length: Int;
}

/** Hashes bytes off the main thread. */
export interface Hasher {
  readonly thread: string;
  sum(values: Array<number>): number;
  digest(data: Uint8Array): Promise<Digest>;
  progress: Event<{ done: number }>;
}

export default defineModule<Hasher>("Hasher", {
  ios: "HasherModule",
  android: "HasherModule",
  workers: true,
}, desc$());

function e$Digest(w, v) { w.str(v["hex"]); w.i32(v["length"]); }
function d$Digest(r) { const o = {}; o["hex"] = r.str(); o["length"] = r.i32(); return o; }
function e$HasherProgressDetail(w, v) { w.f64(v["done"]); }
function d$HasherProgressDetail(r) { const o = {}; o["done"] = r.f64(); return o; }
function desc$() {
  return { name: "Hasher", hash: "26199e748be5e1f8", isDev: true, permissions: [], workers: true, types: {"enums":{},"records":{"Digest":[{"name":"hex","type":{"kind":"string"}},{"name":"length","type":{"kind":"int"}}],"HasherProgressDetail":[{"name":"done","type":{"kind":"number"}}]},"unions":{}}, slots: [
  {"k":"g","name":"thread","type":{"kind":"string"},"observed":false, make: (n, id) => { const h = n.h; return () => h.nativeCall(id); } },
  {"k":"f","name":"sum","async":false,"params":[{"name":"values","type":{"kind":"array","item":{"kind":"number"}},"optional":false}],"returns":{"kind":"number"},"requires":[], make: (n, id) => { const h = n.h; return (a0) => { try { const w = n.w(); w.arr(a0, (w, x1) => { w.f64(x1); }); n.sent(w); return h.nativeCall(id); } catch (x) { n.fail(x, id, [a0]); } }; } },
  {"k":"f","name":"digest","async":true,"params":[{"name":"data","type":{"kind":"buffer","view":"Uint8Array"},"optional":false}],"returns":{"kind":"record","name":"Digest"},"requires":[], make: (n, id) => { const h = n.h; return (a0) => n.async((c) => { try { const w = n.w(); w.buf(a0); n.sent(w); h.nativeCall(id, c); } catch (x) { n.fail(x, id, [a0]); } }, (v) => n.decode(v, (r) => d$Digest(r))); } },
  {"k":"e","name":"progress","detail":{"kind":"record","name":"HasherProgressDetail"},"result":{"kind":"void"}, ...{ decode: (r) => d$HasherProgressDetail(r) } }
] };
}
