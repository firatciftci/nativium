import * as web$ from "./web-gauge.ts";
import type { Bindable, Event, Int } from "@nativium/core/native";
import { defineView } from "@nativium/core/native";

export interface GaugeChange {
  level: number;
}

export type GaugeTone = "calm" | "loud";

/** A gauge drawn by the platform. */
export interface Gauge {
  props: {
    level: Bindable<number, "settle">;
    tone: GaugeTone;
    caption?: string;
    legend: HTMLElement | null;
    pointer: Element | null;
  };
  events: {
    settle: Event<GaugeChange>;
    /** Asks the app whether a level is allowed. */
    check: Event<GaugeChange, boolean>;
    tapped: Event<void>;
  };
  methods: {
    /** Moves the needle. */
    nudge(by: Int): void;
    measure(): Promise<number>;
  };
}

export default defineView<Gauge>("Gauge", {
  ios: { uikit: "GaugeView" },
  android: { view: "GaugeView" },
  web: web$,
}, desc$());

var GaugeInstance;
const GaugeTone$ = ["calm","loud"];
function e$GaugeChange(w, v) { w.f64(v["level"]); }
function d$GaugeChange(r) { const o = {}; o["level"] = r.f64(); return o; }
function e$GaugeProps(w, v) { w.f64(v["level"]); w.u8(w.index(GaugeTone$, v["tone"])); w.opt(v["caption"], (w, x1) => { w.str(x1); }); w.opt(v["legend"], (w, x2) => { w.node(x2); }); w.opt(v["pointer"], (w, x3) => { w.node(x3); }); }
function d$GaugeProps(r) { const o = {}; o["level"] = r.f64(); o["tone"] = GaugeTone$[r.u8()]; { const x = r.opt((r) => r.str(), undefined); if (x !== undefined) o["caption"] = x; } o["legend"] = r.opt((r) => r.bad(), null); o["pointer"] = r.opt((r) => r.bad(), null); return o; }
function e$GaugeSize(w, v) { w.f64(v["width"]); w.f64(v["height"]); }
function d$GaugeSize(r) { const o = {}; o["width"] = r.f64(); o["height"] = r.f64(); return o; }
function desc$() {
  return { name: "Gauge", hash: "10e588fbddcabdf0", isDev: true, permissions: [], types: {"enums":{"GaugeTone":["calm","loud"]},"records":{"GaugeChange":[{"name":"level","type":{"kind":"number"}}],"GaugeProps":[{"name":"level","type":{"kind":"number"}},{"name":"tone","type":{"kind":"enum","name":"GaugeTone"}},{"name":"caption","type":{"kind":"optional","inner":{"kind":"string"},"isNull":false}},{"name":"legend","type":{"kind":"optional","inner":{"kind":"element"},"isNull":true}},{"name":"pointer","type":{"kind":"optional","inner":{"kind":"node"},"isNull":true}}],"GaugeSize":[{"name":"width","type":{"kind":"number"}},{"name":"height","type":{"kind":"number"}}]},"unions":{}}, define: (k$, v$) => { switch (k$) { case "GaugeInstance": GaugeInstance = v$; break; } }, view: {"instance":"GaugeInstance","props":[{"name":"level","bindable":"settle"},{"name":"tone","bindable":null},{"name":"caption","bindable":null},{"name":"legend","bindable":null,"surface":true},{"name":"pointer","bindable":null}],"events":["settle","check","tapped"],"methods":["nudge","measure"]}, slots: [
  {"k":"c","name":"GaugeInstance","params":[{"name":"node","type":{"kind":"int"},"optional":false},{"name":"props","type":{"kind":"record","name":"GaugeProps"},"optional":false}],"owner":"GaugeInstance","checks":[0,1], make: (n, id) => { const h = n.h; return (a0, a1) => { try { const w = n.w(); e$GaugeProps(w, a1); n.sent(w); return h.nativeCall(id, n.int(a0)); } catch (x) { n.fail(x, id, [a0, a1]); } }; } },
  {"k":"f","name":"update","owner":"GaugeInstance","async":false,"params":[{"name":"changed","type":{"kind":"int"},"optional":false},{"name":"props","type":{"kind":"record","name":"GaugeProps"},"optional":false}],"returns":{"kind":"void"},"requires":[],"checks":[0,1], make: (n, id) => { const h = n.h; return (o, a0, a1) => { try { const w = n.w(); e$GaugeProps(w, a1); n.sent(w); return void h.nativeCall(id, o, n.int(a0)); } catch (x) { n.fail(x, id, [a0, a1]); } }; } },
  {"k":"f","name":"close","owner":"GaugeInstance","async":false,"params":[],"returns":{"kind":"void"},"requires":[], make: (n, id) => { const h = n.h; return (o) => { return void h.nativeCall(id, o); }; } },
  {"k":"f","name":"nudge","owner":"GaugeInstance","async":false,"params":[{"name":"by","type":{"kind":"int"},"optional":false}],"returns":{"kind":"void"},"requires":[],"checks":[0], make: (n, id) => { const h = n.h; return (o, a0) => { try { return void h.nativeCall(id, o, n.int(a0)); } catch (x) { n.fail(x, id, [a0]); } }; } },
  {"k":"f","name":"measure","owner":"GaugeInstance","async":true,"params":[],"returns":{"kind":"number"},"requires":[], make: (n, id) => { const h = n.h; return (o) => n.async((c) => { h.nativeCall(id, c, o); }, null); } },
  {"k":"e","name":"settle","owner":"GaugeInstance","detail":{"kind":"record","name":"GaugeChange"},"result":{"kind":"void"}, ...{ decode: (r) => d$GaugeChange(r) } },
  {"k":"e","name":"check","owner":"GaugeInstance","detail":{"kind":"record","name":"GaugeChange"},"result":{"kind":"boolean"}, ...{ decode: (r) => d$GaugeChange(r), answer: (w, v) => { w.bool(v); } } },
  {"k":"e","name":"tapped","owner":"GaugeInstance","detail":{"kind":"void"},"result":{"kind":"void"}, ...{ decode: (r) => undefined } },
  {"k":"e","name":"resize","owner":"GaugeInstance","detail":{"kind":"record","name":"GaugeSize"},"result":{"kind":"void"}, ...{ decode: (r) => d$GaugeSize(r) } }
] };
}
