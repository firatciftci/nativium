import "./early-globals.ts";
import * as capture from "./parts/capture.ts";
import * as domains from "./parts/domains.ts";
import * as eventsource from "./parts/eventsource.ts";
import * as mediastream from "./parts/mediastream.ts";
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
  capture,
  domains,
  eventsource,
  mediastream,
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

export type Parts = typeof PARTS;

export function part<Name extends keyof Parts>(name: Name): Parts[Name] {
  return PARTS[name];
}

export function isPartLoaded(_name: keyof Parts): boolean {
  return true;
}

export function whenPartLoads(_name: keyof Parts, _loaded: () => void): void {}
