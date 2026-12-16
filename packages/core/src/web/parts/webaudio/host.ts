import { nativeHost } from "#connection";
import { DOMException } from "#web/events";

export type AudioEvents = (
  target: number,
  kind: number,
  a: number,
  b: number,
) => void;

export type AudioHost = {
  context: (options: string, events: AudioEvents) => number;
  offline: (
    channels: number,
    length: number,
    sampleRate: number,
    events: AudioEvents,
  ) => number;
  create: (context: number, kind: string, options: string) => number;
  call: (id: number, method: string, args: Array<number>) => number;
  write: (
    id: number,
    method: string,
    args: Array<number>,
    data: Float32Array,
  ) => void;
  readFloats: (
    id: number,
    method: string,
    args: Array<number>,
    out: Float32Array,
  ) => void;
  readBytes: (id: number, method: string, out: Uint8Array) => void;
  decode: (context: number, request: number, bytes: Uint8Array) => void;
  attach: (id: number, events: AudioEvents | null) => void;
  release: (id: number) => void;
};

export const ENDED = 1;
export const STATE = 2;
export const DONE = 3;
export const COMPLETE = 4;
export const DECODED = 5;
export const FAILED = 6;
export const PROCESS = 7;
export const AUDIOPROCESS = 8;
export const PROCESSORERROR = 9;

const loaded: { host?: AudioHost | null } = {};

export function audioHost(): AudioHost {
  if (loaded.host === undefined) {
    loaded.host = nativeHost()?.audio?.() ?? null;
  }
  if (loaded.host == null)
    throw new DOMException("Web Audio is unavailable.", "NotSupportedError");
  return loaded.host;
}

export const released = new FinalizationRegistry<Array<number>>((ids) => {
  const host = loaded.host;
  if (host == null) return;
  for (const id of ids) host.release(id);
});
