import type { Host } from "#host";
import { hasFamily, useFamily } from "#native/linked";
import type { Parts } from "./parts.ts";

export const PARTS_GLOBAL = "__nativiumParts";
export const PARTS_PATH = "/__nativium/";
export const SHARED_GLOBAL = "__nativiumShared";
export const PART_FAMILIES: Readonly<
  Partial<Record<keyof Parts, ReadonlyArray<string>>>
> = {
  canvas: ["canvas", "gl", "webgpu"],
  capture: ["media-capture"],
  contacts: ["contacts"],
  credentials: ["credentials"],
  digitalgoods: ["digital-goods"],
  domains: ["credentials"],
  eventsource: ["eventsource"],
  geolocation: ["geolocation"],
  indexeddb: ["indexeddb"],
  mse: ["media"],
  recorder: ["media-recorder"],
  speech: ["speech-synthesis", "speech-recognition"],
  subtle: ["web-crypto", "push", "webrtc"],
  wasm: ["wasm"],
  webaudio: ["audio"],
  webgl: ["gl"],
  webgpu: ["webgpu"],
  webrtc: ["webrtc"],
  xpath: ["xpath"],
};

const listeners = new Map<string, Array<() => void>>();

function loaded(): Partial<Parts> {
  return (Reflect.get(globalThis, PARTS_GLOBAL) ?? {}) as Partial<Parts>;
}

export function hasPart(name: keyof Parts): boolean {
  return PART_FAMILIES[name]?.some((family) => hasFamily(family)) ?? true;
}

export function isPartLoaded(name: keyof Parts): boolean {
  return loaded()[name] != null;
}

export function whenPartLoads(name: keyof Parts, callback: () => void): void {
  listeners.set(name, [...(listeners.get(name) ?? []), callback]);
}

export function part<Name extends keyof Parts>(name: Name): Parts[Name] {
  const found = loaded()[name];
  if (found != null) return found;
  const host = Reflect.get(globalThis, "__nativium") as Host | undefined;
  const base =
    host?.scriptBase ??
    (Reflect.get(globalThis, "location") as { href: string } | undefined)?.href;
  const url = new URL(`${PARTS_PATH}${name}.js`, base).href;
  const exports = host?.load?.(url) === true ? loaded()[name] : null;
  if (exports == null) {
    const [family] = PART_FAMILIES[name] ?? [];
    if (family != null && !hasPart(name)) useFamily(family);
    throw new Error(`could not load ${url}`);
  }
  const callbacks = listeners.get(name) ?? [];
  listeners.delete(name);
  for (const callback of callbacks) callback();
  return exports;
}
