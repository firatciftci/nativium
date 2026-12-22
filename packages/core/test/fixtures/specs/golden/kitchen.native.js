import type { Event, Int, Latest, Observed } from "@nativium/core/native";
import { defineModule, NativeObject } from "@nativium/core/native";

export type Mode = "fast" | "slow-motion";

export interface Point {
  x: number;
  y: number;
}

export type Shape =
  | { kind: "circle"; center: Point; radius: number }
  | { kind: "square"; side: number };

export interface Take {
  session: Session;
  marks: Array<Session>;
}

/** A recording session. */


/**
Exercises every type the generators handle.
*/
export interface Kitchen {
  /** Adds two numbers. */
  add(a: number, b: number): number;
  count(items: Array<string>): Int;
  mode(): Mode;
  setMode(mode: Mode, isStrict: boolean): void;
  area(shape: Shape): number;
  shapes(): Array<Shape>;
  lookup(table: Record<string, number>, key?: string): number | null;
  bytes(data: Uint8Array): ArrayBuffer;
  echo(value: unknown): unknown;
  load(url: string): Promise<Array<Point>>;
  pause(ms: number, signal?: AbortSignal): Promise<void>;
  ticks(interval: number, signal?: AbortSignal): ReadableStream<Int>;
  headings(): ReadableStream<Latest<Point>>;
  each(items: Array<string>, isKept: (item: string) => boolean): Int;
  ping(done: () => void): Promise<void>;
  big(value: bigint): bigint;
  open(name: string): Session;
  join(first: Session, second?: Session): Int;
  stamp(file: File, when: Date, at: URL): Promise<File>;
  takes(all: Record<string, Session>): Promise<Array<Take>>;
  readonly version: string;
  volume: number;
  readonly level: Observed<number>;
  moved: Event<Point>;
  ready: Event<void>;
  cut: Event<Take>;
}

export default defineModule<Kitchen>("Kitchen", {
  ios: "KitchenModule",
  android: "KitchenModule",
}, desc$());

export var Session;
const Mode$ = ["fast","slow-motion"];
function e$Point(w, v) { w.f64(v["x"]); w.f64(v["y"]); }
function d$Point(r) { const o = {}; o["x"] = r.f64(); o["y"] = r.f64(); return o; }
function e$ShapeCircle(w, v) { e$Point(w, v["center"]); w.f64(v["radius"]); }
function d$ShapeCircle(r) { const o = {}; o["center"] = d$Point(r); o["radius"] = r.f64(); return o; }
function e$ShapeSquare(w, v) { w.f64(v["side"]); }
function d$ShapeSquare(r) { const o = {}; o["side"] = r.f64(); return o; }
function e$Take(w, v) { w.obj(v["session"]); w.arr(v["marks"], (w, x7) => { w.obj(x7); }); }
function d$Take(r) { const o = {}; o["session"] = r.obj("Session"); o["marks"] = r.arr((r) => r.obj("Session")); return o; }
function e$Shape(w, v) { switch (v["kind"]) { case "circle": w.u8(0); e$ShapeCircle(w, v); return; case "square": w.u8(1); e$ShapeSquare(w, v); return; default: throw new TypeError("Shape.kind must be " + "circle, square"); } }
function d$Shape(r) { switch (r.u8()) { case 0: return { "kind": "circle", ...d$ShapeCircle(r) }; case 1: return { "kind": "square", ...d$ShapeSquare(r) }; default: return r.bad(); } }
function desc$() {
  return { name: "Kitchen", hash: "f08fff355e868ef2", isDev: true, permissions: [], types: {"enums":{"Mode":["fast","slow-motion"]},"records":{"Point":[{"name":"x","type":{"kind":"number"}},{"name":"y","type":{"kind":"number"}}],"ShapeCircle":[{"name":"center","type":{"kind":"record","name":"Point"}},{"name":"radius","type":{"kind":"number"}}],"ShapeSquare":[{"name":"side","type":{"kind":"number"}}],"Take":[{"name":"session","type":{"kind":"object","name":"Session"}},{"name":"marks","type":{"kind":"array","item":{"kind":"object","name":"Session"}}}]},"unions":{"Shape":{"name":"Shape","tag":"kind","variants":[{"value":"circle","record":"ShapeCircle"},{"value":"square","record":"ShapeSquare"}]}}}, define: (k$, v$) => { switch (k$) { case "Session": Session = v$; break; } }, slots: [
  {"k":"f","name":"add","async":false,"params":[{"name":"a","type":{"kind":"number"},"optional":false},{"name":"b","type":{"kind":"number"},"optional":false}],"returns":{"kind":"number"},"requires":[], make: (n, id) => { const h = n.h; return (a0, a1) => { return h.nativeCall(id, a0, a1); }; } },
  {"k":"f","name":"count","async":false,"params":[{"name":"items","type":{"kind":"array","item":{"kind":"string"}},"optional":false}],"returns":{"kind":"int"},"requires":[], make: (n, id) => { const h = n.h; return (a0) => { try { const w = n.w(); w.arr(a0, (w, x1) => { w.str(x1); }); n.sent(w); return h.nativeCall(id); } catch (x) { n.fail(x, id, [a0]); } }; } },
  {"k":"f","name":"mode","async":false,"params":[],"returns":{"kind":"enum","name":"Mode"},"requires":[], make: (n, id) => { const h = n.h; return () => { return Mode$[h.nativeCall(id)]; }; } },
  {"k":"f","name":"setMode","async":false,"params":[{"name":"mode","type":{"kind":"enum","name":"Mode"},"optional":false},{"name":"isStrict","type":{"kind":"boolean"},"optional":false}],"returns":{"kind":"void"},"requires":[],"checks":[0], make: (n, id) => { const h = n.h; return (a0, a1) => { try { return void h.nativeCall(id, n.index(Mode$, a0), a1); } catch (x) { n.fail(x, id, [a0, a1]); } }; } },
  {"k":"f","name":"area","async":false,"params":[{"name":"shape","type":{"kind":"union","name":"Shape"},"optional":false}],"returns":{"kind":"number"},"requires":[],"checks":[0], make: (n, id) => { const h = n.h; return (a0) => { try { const w = n.w(); e$Shape(w, a0); n.sent(w); return h.nativeCall(id); } catch (x) { n.fail(x, id, [a0]); } }; } },
  {"k":"f","name":"shapes","async":false,"params":[],"returns":{"kind":"array","item":{"kind":"union","name":"Shape"}},"requires":[], make: (n, id) => { const h = n.h; return () => { n.ready(); return n.read(h.nativeCall(id), (r) => r.arr((r) => d$Shape(r))); }; } },
  {"k":"f","name":"lookup","async":false,"params":[{"name":"table","type":{"kind":"map","value":{"kind":"number"}},"optional":false},{"name":"key","type":{"kind":"optional","inner":{"kind":"string"},"isNull":false},"optional":true}],"returns":{"kind":"optional","inner":{"kind":"number"},"isNull":true},"requires":[], make: (n, id) => { const h = n.h; return (a0, a1) => { try { const w = n.w(); w.dict(a0, (w, x2) => { w.f64(x2); }); w.opt(a1, (w, x3) => { w.str(x3); }); n.sent(w); return n.read(h.nativeCall(id), (r) => r.opt((r) => r.f64(), null)); } catch (x) { n.fail(x, id, [a0, a1]); } }; } },
  {"k":"f","name":"bytes","async":false,"params":[{"name":"data","type":{"kind":"buffer","view":"Uint8Array"},"optional":false}],"returns":{"kind":"buffer","view":"ArrayBuffer"},"requires":[], make: (n, id) => { const h = n.h; return (a0) => { n.ready(); return n.read(h.nativeCall(id, a0), (r) => r.buf("ArrayBuffer")); }; } },
  {"k":"f","name":"echo","async":false,"params":[{"name":"value","type":{"kind":"unknown"},"optional":false}],"returns":{"kind":"unknown"},"requires":[], make: (n, id) => { const h = n.h; return (a0) => { try { const w = n.w(); w.json(a0); n.sent(w); return n.read(h.nativeCall(id), (r) => r.json()); } catch (x) { n.fail(x, id, [a0]); } }; } },
  {"k":"f","name":"load","async":true,"params":[{"name":"url","type":{"kind":"string"},"optional":false}],"returns":{"kind":"array","item":{"kind":"record","name":"Point"}},"requires":[], make: (n, id) => { const h = n.h; return (a0) => n.async((c) => { h.nativeCall(id, c, a0); }, (v) => n.decode(v, (r) => r.arr((r) => d$Point(r)))); } },
  {"k":"f","name":"pause","async":true,"params":[{"name":"ms","type":{"kind":"number"},"optional":false},{"name":"signal","type":{"kind":"optional","inner":{"kind":"signal"},"isNull":false},"optional":true}],"returns":{"kind":"void"},"requires":[], make: (n, id) => { const h = n.h; return (a0, a1) => n.async((c) => { h.nativeCall(id, c, a0); }, null, a1); } },
  {"k":"f","name":"ticks","async":false,"params":[{"name":"interval","type":{"kind":"number"},"optional":false},{"name":"signal","type":{"kind":"optional","inner":{"kind":"signal"},"isNull":false},"optional":true}],"returns":{"kind":"stream","item":{"kind":"int"},"latest":false},"requires":[], make: (n, id) => { const h = n.h; return (a0, a1) => n.stream((c) => { h.nativeCall(id, c, a0); }, null, a1); } },
  {"k":"f","name":"headings","async":false,"params":[],"returns":{"kind":"stream","item":{"kind":"record","name":"Point"},"latest":true},"requires":[], make: (n, id) => { const h = n.h; return () => n.stream((c) => { h.nativeCall(id, c); }, (v) => n.decode(v, (r) => d$Point(r))); } },
  {"k":"f","name":"each","async":false,"params":[{"name":"items","type":{"kind":"array","item":{"kind":"string"}},"optional":false},{"name":"isKept","type":{"kind":"callback","params":[{"name":"item","type":{"kind":"string"},"optional":false}],"returns":{"kind":"boolean"}},"optional":false}],"returns":{"kind":"int"},"requires":[], make: (n, id) => { const h = n.h; return (a0, a1) => { try { const w = n.w(); w.arr(a0, (w, x4) => { w.str(x4); }); n.sent(w); return h.nativeCall(id, n.callback(a1, (r) => r.str(), (w, v) => { w.bool(v); })); } catch (x) { n.fail(x, id, [a0, a1]); } }; } },
  {"k":"f","name":"ping","async":true,"params":[{"name":"done","type":{"kind":"callback","params":[],"returns":{"kind":"void"}},"optional":false}],"returns":{"kind":"void"},"requires":[], make: (n, id) => { const h = n.h; return (a0) => n.async((c) => { h.nativeCall(id, c, n.callback(a0, null, null)); }, null); } },
  {"k":"f","name":"big","async":false,"params":[{"name":"value","type":{"kind":"bigint"},"optional":false}],"returns":{"kind":"bigint"},"requires":[], make: (n, id) => { const h = n.h; return (a0) => { try { const w = n.w(); w.i64(a0); n.sent(w); return n.read(h.nativeCall(id), (r) => r.i64()); } catch (x) { n.fail(x, id, [a0]); } }; } },
  {"k":"f","name":"open","async":false,"params":[{"name":"name","type":{"kind":"string"},"optional":false}],"returns":{"kind":"object","name":"Session"},"requires":[], make: (n, id) => { const h = n.h; return (a0) => { return n.object(h.nativeCall(id, a0), "Session"); }; } },
  {"k":"f","name":"join","async":false,"params":[{"name":"first","type":{"kind":"object","name":"Session"},"optional":false},{"name":"second","type":{"kind":"optional","inner":{"kind":"object","name":"Session"},"isNull":false},"optional":true}],"returns":{"kind":"int"},"requires":[], make: (n, id) => { const h = n.h; return (a0, a1) => { return h.nativeCall(id, n.handle(a0), n.handle(a1)); }; } },
  {"k":"f","name":"stamp","async":true,"params":[{"name":"file","type":{"kind":"file"},"optional":false},{"name":"when","type":{"kind":"date"},"optional":false},{"name":"at","type":{"kind":"url"},"optional":false}],"returns":{"kind":"file"},"requires":[], make: (n, id) => { const h = n.h; return (a0, a1, a2) => n.async((c) => { try { const w = n.w(); w.file(a0); w.f64(a1.getTime()); w.str(String(a2)); n.sent(w); h.nativeCall(id, c); } catch (x) { n.fail(x, id, [a0, a1, a2]); } }, (v) => n.decode(v, (r) => r.file())); } },
  {"k":"f","name":"takes","async":true,"params":[{"name":"all","type":{"kind":"map","value":{"kind":"object","name":"Session"}},"optional":false}],"returns":{"kind":"array","item":{"kind":"record","name":"Take"}},"requires":[], make: (n, id) => { const h = n.h; return (a0) => n.async((c) => { try { const w = n.w(); w.dict(a0, (w, x5) => { w.obj(x5); }); n.sent(w); h.nativeCall(id, c); } catch (x) { n.fail(x, id, [a0]); } }, (v) => n.decode(v, (r) => r.arr((r) => d$Take(r)))); } },
  {"k":"g","name":"version","type":{"kind":"string"},"observed":false, make: (n, id) => { const h = n.h; return () => h.nativeCall(id); } },
  {"k":"g","name":"volume","type":{"kind":"number"},"observed":false, make: (n, id) => { const h = n.h; return () => h.nativeCall(id); } },
  {"k":"s","name":"volume","type":{"kind":"number"},"observed":false, make: (n, id) => { const h = n.h; return (v) => { h.nativeCall(id, v); }; } },
  {"k":"g","name":"level","type":{"kind":"number"},"observed":true, make: (n, id) => { const h = n.h; return () => h.nativeCall(id); } },
  {"k":"o","name":"level"},
  {"k":"e","name":"moved","detail":{"kind":"record","name":"Point"},"result":{"kind":"void"}, ...{ decode: (r) => d$Point(r) } },
  {"k":"e","name":"ready","detail":{"kind":"void"},"result":{"kind":"void"}, ...{ decode: (r) => undefined } },
  {"k":"e","name":"cut","detail":{"kind":"record","name":"Take"},"result":{"kind":"void"}, ...{ decode: (r) => d$Take(r) } },
  {"k":"c","name":"Session","params":[{"name":"name","type":{"kind":"string"},"optional":false},{"name":"limit","type":{"kind":"optional","inner":{"kind":"int"},"isNull":false},"optional":true}],"owner":"Session","checks":[1], make: (n, id) => { const h = n.h; return (a0, a1) => { try { const w = n.w(); w.opt(a1, (w, x6) => { w.i32(x6); }); n.sent(w); return h.nativeCall(id, a0); } catch (x) { n.fail(x, id, [a0, a1]); } }; } },
  {"k":"g","name":"name","owner":"Session","type":{"kind":"string"},"observed":false, make: (n, id) => { const h = n.h; return (o) => h.nativeCall(id, o); } },
  {"k":"g","name":"rate","owner":"Session","type":{"kind":"number"},"observed":false, make: (n, id) => { const h = n.h; return (o) => h.nativeCall(id, o); } },
  {"k":"s","name":"rate","owner":"Session","type":{"kind":"number"},"observed":false, make: (n, id) => { const h = n.h; return (o, v) => { h.nativeCall(id, o, v); }; } },
  {"k":"g","name":"state","owner":"Session","type":{"kind":"enum","name":"Mode"},"observed":true, make: (n, id) => { const h = n.h; return (o) => Mode$[h.nativeCall(id, o)]; } },
  {"k":"o","name":"state","owner":"Session"},
  {"k":"e","name":"level","owner":"Session","detail":{"kind":"number"},"result":{"kind":"void"}, ...{ decode: (r) => r.f64() } },
  {"k":"f","name":"start","owner":"Session","async":true,"params":[{"name":"data","type":{"kind":"buffer","view":"Uint8Array"},"optional":false}],"returns":{"kind":"void"},"requires":[], make: (n, id) => { const h = n.h; return (o, a0) => n.async((c) => { try { const w = n.w(); w.buf(a0); n.sent(w); h.nativeCall(id, c, o); } catch (x) { n.fail(x, id, [a0]); } }, null); } },
  {"k":"f","name":"stop","owner":"Session","async":true,"params":[],"returns":{"kind":"blob"},"requires":[], make: (n, id) => { const h = n.h; return (o) => n.async((c) => { h.nativeCall(id, c, o); }, (v) => n.decode(v, (r) => r.blob())); } },
  {"k":"f","name":"next","owner":"Session","async":false,"params":[],"returns":{"kind":"optional","inner":{"kind":"object","name":"Session"},"isNull":true},"requires":[], make: (n, id) => { const h = n.h; return (o) => { return n.object(h.nativeCall(id, o), "Session"); }; } },
  {"k":"f","name":"siblings","owner":"Session","async":false,"params":[],"returns":{"kind":"array","item":{"kind":"object","name":"Session"}},"requires":[], make: (n, id) => { const h = n.h; return (o) => { n.ready(); return n.read(h.nativeCall(id, o), (r) => r.arr((r) => r.obj("Session"))); }; } },
  {"k":"f","name":"close","owner":"Session","async":false,"params":[],"returns":{"kind":"void"},"requires":[], make: (n, id) => { const h = n.h; return (o) => { return void h.nativeCall(id, o); }; } }
] };
}
