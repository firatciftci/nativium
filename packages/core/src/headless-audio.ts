import type { AudioEvents, AudioHost } from "./web/parts/webaudio/host.ts";
import { binding } from "./binding.ts";

type Binding = {
  audioContext?: (options: string, events: AudioEvents) => number;
  audioOffline: (
    channels: number,
    length: number,
    sampleRate: number,
    events: AudioEvents,
  ) => number;
  audioCreate: (context: number, kind: string, options: string) => number;
  audioCall: (id: number, method: string, args: Array<number>) => number;
  audioWrite: (
    id: number,
    method: string,
    args: Array<number>,
    data: Float32Array,
  ) => void;
  audioReadFloats: (
    id: number,
    method: string,
    args: Array<number>,
    out: Float32Array,
  ) => void;
  audioReadBytes: (id: number, method: string, out: Uint8Array) => void;
  audioDecode: (context: number, request: number, bytes: Uint8Array) => void;
  audioAttach: (id: number, events: AudioEvents | null) => void;
  audioRelease: (id: number) => void;
  audioLive: () => number;
};

const native = binding as Binding;

export function headlessAudio(): AudioHost | null {
  const context = native.audioContext;
  if (context == null) return null;
  return {
    context,
    offline: native.audioOffline,
    create: native.audioCreate,
    call: native.audioCall,
    write: native.audioWrite,
    readFloats: native.audioReadFloats,
    readBytes: native.audioReadBytes,
    decode: native.audioDecode,
    attach: native.audioAttach,
    release: native.audioRelease,
    live: native.audioLive,
  };
}
