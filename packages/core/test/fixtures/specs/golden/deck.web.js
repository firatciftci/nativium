import { Session as ext$Session } from "./kitchen.native.ts";
import type { Int } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";
import type { Session } from "./kitchen.native.ts";

export interface Shelf {
  sessions: Array<Session>;
}

/** Holds sessions that another spec declares. */
export interface Deck {
  hold(session: Session): Int;
  shelf(): Shelf;
  first(): Promise<Session | null>;
}

export default defineModule<Deck>("Deck", {
  ios: "DeckModule",
  android: "DeckModule",
}, desc$());

function e$Shelf(w, v) { w.arr(v["sessions"], (w, x1) => { w.obj(x1); }); }
function d$Shelf(r) { const o = {}; o["sessions"] = r.arr((r) => r.obj("Session")); return o; }
function desc$() {
  return { name: "Deck", hash: "f2d0db79933241fe", isDev: true, permissions: [], types: {"enums":{},"records":{"Shelf":[{"name":"sessions","type":{"kind":"array","item":{"kind":"object","name":"Session"}}}]},"unions":{}}, external: { "Session": () => ext$Session }, slots: [
  {"k":"f","name":"hold","async":false,"params":[{"name":"session","type":{"kind":"object","name":"Session"},"optional":false}],"returns":{"kind":"int"},"requires":[], make: (n, id) => { const h = n.h; return (a0) => { return h.nativeCall(id, n.handle(a0)); }; } },
  {"k":"f","name":"shelf","async":false,"params":[],"returns":{"kind":"record","name":"Shelf"},"requires":[], make: (n, id) => { const h = n.h; return () => { n.ready(); return n.read(h.nativeCall(id), (r) => d$Shelf(r)); }; } },
  {"k":"f","name":"first","async":true,"params":[],"returns":{"kind":"optional","inner":{"kind":"object","name":"Session"},"isNull":true},"requires":[], make: (n, id) => { const h = n.h; return () => n.async((c) => { h.nativeCall(id, c); }, (v) => n.object(v, "Session")); } }
] };
}
