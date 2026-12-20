import { binding } from "#binding";
import type { TrackHost } from "./web/mediastream.ts";

export const trackBinding = binding as {
  tracksTable: () => number;
  trackSource: (kind: number, width?: number, height?: number) => number;
  trackSourcePush: (
    source: number,
    width: number,
    height: number,
    timestampUs?: number,
  ) => void;
  trackAudioSource: (sampleRate: number, channels: number) => [number, number];
  trackSourcePushAudio: (
    source: number,
    samples: Int16Array,
    channels: number,
    sampleRate: number,
    timestampUs: number,
  ) => void;
  trackSourceMuted: (source: number, isMuted: boolean) => void;
  trackSourceEnd: (source: number) => void;
  trackCreate: (source: number) => number;
  trackClone: (track: number) => number;
  trackStop: (track: number) => void;
  trackRelease: (track: number) => void;
  trackAdopt: (track: number) => void;
  tracksLive: () => number;
  trackSetEnabled: (track: number, isEnabled: boolean) => void;
  trackState: (track: number) => number;
  trackKind: (track: number) => number;
  trackSettings: TrackHost["settings"];
  trackObserve: (track: number, callback: (event: number) => void) => number;
  trackUnobserve: (track: number, observer: number) => void;
  trackCountFrames: (track: number) => number;
  trackFrames: (key: number) => [number, number];
  trackStoppedSources: () => Array<number>;
  trackCaptureCanvas: (frameRate: number) => [number, number];
  trackPushCanvas: (source: number, canvas: number) => boolean;
  trackFakeCapture: (
    kind: number,
    width: number,
    height: number,
    frameRate: number,
    sampleRate: number,
    channels: number,
  ) => number;
  trackFakeReconfigure: (
    track: number,
    width: number,
    height: number,
    frameRate: number,
  ) => boolean;
};

export const headlessTracks: TrackHost = {
  clone: trackBinding.trackClone,
  stop: trackBinding.trackStop,
  release: trackBinding.trackRelease,
  adopt: trackBinding.trackAdopt,
  live: trackBinding.tracksLive,
  setEnabled: trackBinding.trackSetEnabled,
  state: trackBinding.trackState,
  kind: trackBinding.trackKind,
  settings: trackBinding.trackSettings,
  observe: trackBinding.trackObserve,
  unobserve: trackBinding.trackUnobserve,
  captureCanvas: trackBinding.trackCaptureCanvas,
  pushCanvas: trackBinding.trackPushCanvas,
  audioSource: trackBinding.trackAudioSource,
  isFakeCapture: true,
  fakeCapture: trackBinding.trackFakeCapture,
  fakeReconfigure: trackBinding.trackFakeReconfigure,
};
