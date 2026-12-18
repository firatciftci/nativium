import type * as contacts from "./parts/contacts.ts";
import type * as credentials from "./parts/credentials.ts";
import type * as digitalgoods from "./parts/digitalgoods.ts";
import type * as geolocation from "./parts/geolocation.ts";
import type * as speech from "./parts/speech.ts";
import type * as xpath from "./parts/xpath.ts";
import "./early-globals.ts";
import * as canvas from "./parts/canvas.ts";
import * as capture from "./parts/capture.ts";
import * as domains from "./parts/domains.ts";
import * as eventsource from "./parts/eventsource.ts";
import * as indexeddb from "./parts/indexeddb.ts";
import * as mse from "./parts/mse.ts";
import * as recorder from "./parts/recorder.ts";
import * as streams from "./parts/streams.ts";
import * as subtle from "./parts/subtle.ts";
import * as timing from "./parts/timing.ts";
import * as urlpattern from "./parts/urlpattern.ts";
import * as wasm from "./parts/wasm.ts";
import * as webaudio from "./parts/webaudio.ts";
import * as webgl from "./parts/webgl.ts";
import * as webgpu from "./parts/webgpu.ts";
import * as webrtc from "./parts/webrtc.ts";

const PARTS = {
  canvas,
  capture,
  domains,
  eventsource,
  indexeddb,
  mse,
  recorder,
  streams,
  subtle,
  timing,
  urlpattern,
  wasm,
  webaudio,
  webgl,
  webgpu,
  webrtc,
};

type DomParts = {
  contacts: typeof contacts;
  credentials: typeof credentials;
  digitalgoods: typeof digitalgoods;
  geolocation: typeof geolocation;
  speech: typeof speech;
  xpath: typeof xpath;
};

export type Parts = typeof PARTS & DomParts;

function domParts(): Partial<DomParts> {
  return (Reflect.get(globalThis, Symbol.for("nativium.domParts")) ??
    {}) as Partial<DomParts>;
}

export function registerDomParts(parts: Partial<DomParts>): void {
  Reflect.set(globalThis, Symbol.for("nativium.domParts"), {
    ...domParts(),
    ...parts,
  });
}

export function part<Name extends keyof Parts>(name: Name): Parts[Name] {
  const parts = (
    Object.hasOwn(PARTS, name) ? PARTS : domParts()
  ) as Partial<Parts>;
  const found = parts[name];
  if (found == null) throw new Error(`the ${name} part has not loaded`);
  return found;
}

export function isPartLoaded(name: keyof Parts): boolean {
  return Object.hasOwn(PARTS, name) || Object.hasOwn(domParts(), name);
}

export function whenPartLoads(_name: keyof Parts, _loaded: () => void): void {}
