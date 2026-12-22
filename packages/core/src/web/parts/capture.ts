import type {
  CaptureDevice,
  CaptureRequest,
  MediaStreamTrack,
  TrackHost,
  TrackInit,
} from "#web/mediastream";
import { nativeHost } from "#connection";
import { hasFamily, useFamily } from "#native/linked";
import {
  ensurePermission,
  registerPermission,
  sourceState,
} from "#native/permissions";
import { toInt32 } from "#native/validate";
import Capture from "#web/capture.native";
import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  trust,
  withEventHandlers,
} from "#web/events";
import { idl, slotted } from "#web/idl";
import {
  grantMediaAccess,
  MediaStream,
  trackFromHost,
  tracks,
} from "#web/mediastream";

type Dict = Record<string, unknown>;
type Kind = "audio" | "video";
type Range = { min: number; max: number };
type Region = { x: Range; y: Range; aspect: Range; rate: Range };
type Device = CaptureDevice & { deviceId: string; groupId: string };
type VideoChoice = {
  device: Device;
  native: Array<number>;
  isCropped: boolean;
  region: Region;
};
type AudioChoice = {
  device: Device;
  flags: Record<string, boolean>;
  rate: Range;
  channels: Range;
};
type Selected = {
  device: Device;
  native: Array<number>;
  settings: Dict;
  request: CaptureRequest;
  constraints: Dict;
};

const INTERNAL = Symbol("capture");
const PREFIX = "Failed to execute 'getUserMedia' on 'MediaDevices': ";
const DEFAULT_WIDTH = 640;
const DEFAULT_HEIGHT = 480;
const PROCESSED_RATE = 48_000;
const LATENCY = 0.01;
const ANDROID_LATENCY = { max: 0.032, min: 0.02 };
const SAMPLE_SIZE = 16;
const ANY: Range = { min: -Infinity, max: Infinity };
const ECHO_CANCELLATION: Set<unknown> = new Set([
  true,
  false,
  "remote-only",
  "all",
]);
const MAX_STRING = 500;
const SUPPORTED = [
  "aspectRatio",
  "autoGainControl",
  "brightness",
  "channelCount",
  "colorTemperature",
  "contrast",
  "deviceId",
  "displaySurface",
  "echoCancellation",
  "exposureCompensation",
  "exposureMode",
  "exposureTime",
  "facingMode",
  "focusDistance",
  "focusMode",
  "frameRate",
  "groupId",
  "height",
  "iso",
  "latency",
  "noiseSuppression",
  "pan",
  "pointsOfInterest",
  "resizeMode",
  "restrictOwnAudio",
  "sampleRate",
  "sampleSize",
  "saturation",
  "sharpness",
  "suppressLocalAudioPlayback",
  "tilt",
  "torch",
  "voiceIsolation",
  "whiteBalanceMode",
  "width",
  "zoom",
];

const CAMERA = [
  [96, 96, 20],
  [320, 240, 20],
  [640, 480, 20],
  [1280, 720, 20],
  [1920, 1080, 20],
  [3840, 2160, 20],
];

function fake(
  kind: CaptureDevice["kind"],
  id: string,
  label: string,
): CaptureDevice {
  const isVideo = kind === "videoinput";
  return {
    kind,
    id,
    label,
    group: `${id}:${kind}`,
    facing: "",
    formats: isVideo ? CAMERA : [[44_100, 2]],
    settings: isVideo
      ? {
          exposureMode: "manual",
          exposureTime: 50,
          focusDistance: 50,
          focusMode: "manual",
        }
      : {},
    capabilities: isVideo
      ? {
          exposureMode: ["manual", "continuous"],
          exposureTime: { max: 100, min: 10, step: 5 },
          focusDistance: { max: 100, min: 10, step: 5 },
          focusMode: ["manual", "continuous"],
        }
      : {},
  };
}

const FAKE_DEVICES = [
  fake("audioinput", "default", "Fake Default Audio Input"),
  fake("audioinput", "fake_audio_input_1", "Fake Audio Input 1"),
  fake("audioinput", "fake_audio_input_2", "Fake Audio Input 2"),
  fake("videoinput", "fake_device_0", "fake_device_0"),
  fake("audiooutput", "default", "Fake Default Audio Output"),
  fake("audiooutput", "fake_audio_output_1", "Fake Audio Output 1"),
  fake("audiooutput", "fake_audio_output_2", "Fake Audio Output 2"),
];

function hasCapture(): boolean {
  return Capture.supported && hasFamily("media-capture");
}

function listed(): Array<CaptureDevice> {
  if (tracks().isFakeCapture === true) return FAKE_DEVICES;
  return hasCapture() ? Capture.sources() : [];
}

const turned = new Set<number>();

function whole(request: CaptureRequest): CaptureRequest {
  return {
    ...request,
    width: toInt32(request.width),
    height: toInt32(request.height),
    sourceWidth: toInt32(request.sourceWidth),
    sourceHeight: toInt32(request.sourceHeight),
    sampleRate: toInt32(request.sampleRate),
    channelCount: toInt32(request.channelCount),
  };
}

function open(device: CaptureDevice, request: CaptureRequest): number {
  const found = tracks();
  if (found.isFakeCapture !== true || found.fakeCapture == null) {
    if (!hasCapture()) return 0;
    const id = Capture.open(device.id, whole(request));
    const { width, height } = found.settings(id);
    if (
      width !== height &&
      width === request.height &&
      height === request.width
    )
      turned.add(id);
    return id;
  }
  return found.fakeCapture(
    device.kind === "videoinput" ? 1 : 0,
    request.width,
    request.height,
    request.frameRate,
    request.sampleRate,
    request.channelCount,
  );
}

function reconfigure(id: number, request: CaptureRequest): void {
  const found = tracks();
  if (found.isFakeCapture === true)
    found.fakeReconfigure?.(
      id,
      request.width,
      request.height,
      request.frameRate,
    );
  else if (hasCapture()) Capture.reconfigure(id, whole(request));
}

const errors = new WeakMap<object, string>();

export class OverconstrainedError extends DOMException {
  constructor(constraint: unknown, message: unknown = "") {
    super(String(message), "OverconstrainedError");
    errors.set(this, String(constraint));
  }

  get constraint(): string {
    const found = errors.get(this);
    if (found == null) throw new TypeError("Illegal invocation");
    return found;
  }
}
idl(OverconstrainedError);

function isObject(value: unknown): value is Dict {
  return typeof value === "object" && value != null;
}

function numberRange(value: unknown): Range & { ideal: number | null } {
  if (typeof value === "number")
    return { min: -Infinity, max: Infinity, ideal: value };
  if (!isObject(value)) return { ...ANY, ideal: null };
  const exact = typeof value.exact === "number" ? value.exact : null;
  const number = (key: string, fallback: number): number =>
    typeof value[key] === "number" ? value[key] : fallback;
  return {
    min: exact ?? number("min", -Infinity),
    max: exact ?? number("max", Infinity),
    ideal: typeof value.ideal === "number" ? value.ideal : null,
  };
}

function list(value: unknown): Array<string> | null {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.map(String);
  return null;
}

function choices(value: unknown): {
  exact: Array<string> | null;
  ideal: Array<string> | null;
} {
  if (isObject(value) && !Array.isArray(value))
    return { exact: list(value.exact), ideal: list(value.ideal) };
  return { exact: null, ideal: list(value) };
}

function asFlag(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  return ECHO_CANCELLATION.has(value) ? true : null;
}

function flag(value: unknown): {
  exact: boolean | null;
  ideal: boolean | null;
} {
  if (!isObject(value) || Array.isArray(value))
    return { exact: null, ideal: asFlag(value) };
  return { exact: asFlag(value.exact), ideal: asFlag(value.ideal) };
}

function echoMode(value: unknown): string | null {
  const given = isObject(value) ? (value.exact ?? value.ideal) : value;
  return typeof given === "string" && ECHO_CANCELLATION.has(given)
    ? given
    : null;
}

function hasLongString(value: unknown): boolean {
  if (typeof value === "string") return value.length > MAX_STRING;
  if (!isObject(value)) return false;
  for (const entry of Object.values(value))
    if (hasLongString(entry)) return true;
  return false;
}

function distance(actual: number, ideal: number | null): number {
  if (ideal == null || actual === ideal) return 0;
  return Math.abs(actual - ideal) / Math.max(Math.abs(actual), Math.abs(ideal));
}

function mismatch<T>(actual: T, ideal: Array<T> | T | null): number {
  if (ideal == null) return 0;
  return (Array.isArray(ideal) ? ideal.includes(actual) : ideal === actual)
    ? 0
    : 1;
}

function narrow(range: Range, constraint: Range): Range {
  return {
    min: Math.max(range.min, constraint.min),
    max: Math.min(range.max, constraint.max),
  };
}

function isEmpty(range: Range): boolean {
  return range.min > range.max;
}

function isFitting(region: Region): boolean {
  const { x, y, aspect } = region;
  if (isEmpty(x) || isEmpty(y) || isEmpty(aspect) || isEmpty(region.rate))
    return false;
  return aspect.min <= x.max / y.min && aspect.max >= x.min / y.max;
}

function clamp(value: number, range: Range): number {
  return Math.min(range.max, Math.max(range.min, value));
}

function onLine(
  target: Array<number>,
  region: Region,
  ratio: number,
): Array<number> | null {
  if (ratio < region.aspect.min || ratio > region.aspect.max) return null;
  const low = Math.max(region.y.min, region.x.min / ratio);
  const high = Math.min(region.y.max, region.x.max / ratio);
  if (low > high) return null;
  const [tx = 0, ty = 0] = target;
  const y = clamp((ratio * tx + ty) / (ratio * ratio + 1), {
    min: low,
    max: high,
  });
  return [ratio * y, y];
}

function closest(target: Array<number>, region: Region): Array<number> {
  const [tx = 0, ty = 0] = target;
  const x = clamp(tx, region.x);
  const y = clamp(ty, region.y);
  const ratio = x / y;
  if (ratio >= region.aspect.min && ratio <= region.aspect.max) return [x, y];
  const bound =
    ratio < region.aspect.min ? region.aspect.min : region.aspect.max;
  return onLine(target, region, bound) ?? [x, y];
}

function videoPoint(
  choice: VideoChoice,
  ideals: Dict,
  preferred: Array<number> | null,
): Array<number> {
  const [width = 0, height = 1] = choice.native;
  if (!choice.isCropped) return [width, height];
  const idealWidth = numberRange(ideals.width).ideal;
  const idealHeight = numberRange(ideals.height).ideal;
  if (idealWidth != null && idealHeight != null)
    return closest([idealWidth, idealHeight], choice.region).map((value) =>
      Math.trunc(value),
    );
  const idealAspect = numberRange(ideals.aspectRatio).ideal;
  const ratio = idealAspect ?? width / height;
  let target = preferred ?? [width, height];
  if (idealWidth != null) target = [idealWidth, idealWidth / ratio];
  else if (idealHeight != null) target = [idealHeight * ratio, idealHeight];
  else if (idealAspect != null) {
    const x = Math.min(width, height * ratio);
    target = [x, x / ratio];
  }
  const point =
    onLine(target, choice.region, ratio) ?? closest(target, choice.region);
  return point.map((value) => Math.trunc(value + 1e-9));
}

const VIDEO_ORDER = [
  "deviceId",
  "groupId",
  "facingMode",
  "resizeMode",
  "width",
  "height",
  "aspectRatio",
  "frameRate",
];
const AUDIO_ORDER = [
  "deviceId",
  "groupId",
  "sampleRate",
  "sampleSize",
  "channelCount",
  "latency",
  "echoCancellation",
  "autoGainControl",
  "noiseSuppression",
  "voiceIsolation",
];

function identity(
  device: Device,
  key: string,
  constraint: unknown,
): boolean | null {
  const values: Record<string, string> = {
    deviceId: device.deviceId,
    groupId: device.groupId,
    facingMode: device.facing,
  };
  const value = values[key];
  if (value == null) return null;
  const { exact } = choices(constraint);
  return exact == null || (value !== "" && exact.includes(value));
}

function canApplyVideo(
  choice: VideoChoice,
  key: string,
  value: unknown,
): boolean {
  const known = identity(choice.device, key, value);
  if (known != null) return known;
  const { region } = choice;
  if (key === "resizeMode") {
    const { exact } = choices(value);
    return (
      exact == null ||
      exact.includes(choice.isCropped ? "crop-and-scale" : "none")
    );
  }
  const range = numberRange(value);
  switch (key) {
    case "width": {
      region.x = narrow(region.x, range);
      break;
    }
    case "height": {
      region.y = narrow(region.y, range);
      break;
    }
    case "aspectRatio": {
      region.aspect = narrow(region.aspect, range);
      break;
    }
    case "frameRate": {
      region.rate = narrow(region.rate, range);
      break;
    }
    default:
  }
  return isFitting(region);
}

const FIXED: Record<string, number> = {
  latency: LATENCY,
  sampleSize: SAMPLE_SIZE,
};

function canApplyAudio(
  choice: AudioChoice,
  key: string,
  value: unknown,
): boolean {
  const known = identity(choice.device, key, value);
  if (known != null) return known;
  const fixed = FIXED[key];
  if (fixed != null) {
    const range = numberRange(value);
    return range.min <= fixed && fixed <= range.max;
  }
  const state = choice.flags[key];
  if (state != null) {
    const { exact } = flag(value);
    return exact == null || exact === state;
  }
  if (key === "voiceIsolation") return flag(value).exact !== true;
  if (key === "sampleRate")
    choice.rate = narrow(choice.rate, numberRange(value));
  else if (key === "channelCount")
    choice.channels = narrow(choice.channels, numberRange(value));
  return !isEmpty(choice.rate) && !isEmpty(choice.channels);
}

function narrowAll<T>(
  found: Array<T>,
  sets: Array<Dict>,
  order: Array<string>,
  canApply: (choice: T, key: string, value: unknown) => boolean,
): { found: Array<T>; failed: string | null } {
  let remaining = found;
  for (const set of sets)
    for (const key of order) {
      if (set[key] === undefined) continue;
      remaining = remaining.filter((choice) => canApply(choice, key, set[key]));
      if (remaining.length === 0) return { found: remaining, failed: key };
    }
  return { found: remaining, failed: null };
}

function narrowAdvanced<T>(
  make: () => Array<T>,
  basic: Dict,
  order: Array<string>,
  canApply: (choice: T, key: string, value: unknown) => boolean,
): { found: Array<T>; failed: string | null } {
  const sets = [basic];
  const first = narrowAll(make(), sets, order, canApply);
  if (first.failed != null) return first;
  const advanced = Array.isArray(basic.advanced) ? basic.advanced : [];
  for (const set of advanced) {
    if (!isObject(set)) continue;
    const exact: Dict = {};
    for (const [key, value] of Object.entries(set))
      exact[key] =
        isObject(value) && !Array.isArray(value) ? value : { exact: value };
    const tried = narrowAll(make(), [...sets, exact], order, canApply);
    if (tried.found.length > 0) sets.push(exact);
  }
  return narrowAll(make(), sets, order, canApply);
}

function best<T>(scored: Array<[T, Array<number>]>): T | null {
  let found: [T, Array<number>] | null = null;
  for (const entry of scored) {
    if (found == null) {
      found = entry;
      continue;
    }
    const [, score] = entry;
    const [, current] = found;
    for (const [index, value] of score.entries()) {
      const other = current[index] ?? 0;
      if (value === other) continue;
      if (value < other) found = entry;
      break;
    }
  }
  return found?.[0] ?? null;
}

function videoChoices(devices: Array<Device>): Array<VideoChoice> {
  const found: Array<VideoChoice> = [];
  for (const device of devices)
    for (const native of device.formats) {
      const [width = 0, height = 0, rate = 0] = native;
      for (const isCropped of [false, true])
        found.push({
          device,
          native,
          isCropped,
          region: {
            x: { min: isCropped ? 1 : width, max: width },
            y: { min: isCropped ? 1 : height, max: height },
            aspect: { min: 0, max: Infinity },
            rate: { min: Number.EPSILON, max: rate },
          },
        });
    }
  return found;
}

function selectVideo(
  devices: Array<Device>,
  constraints: Dict,
  kept: Selected | null = null,
): Selected {
  const { found, failed } = narrowAdvanced(
    () => videoChoices(devices),
    constraints,
    VIDEO_ORDER,
    canApplyVideo,
  );
  if (failed != null) throw new OverconstrainedError(failed, "");
  const idealRate = numberRange(constraints.frameRate).ideal;
  const preferred =
    kept == null
      ? null
      : [Number(kept.settings.width), Number(kept.settings.height)];
  const [defaultWidth = DEFAULT_WIDTH, defaultHeight = DEFAULT_HEIGHT] =
    preferred ?? [];
  const scored: Array<[Selected, Array<number>]> = [];
  for (const choice of found) {
    const [width, height] = videoPoint(choice, constraints, preferred);
    if (width == null || height == null) continue;
    const [nativeWidth, nativeHeight] = choice.native;
    const isNative = width === nativeWidth && height === nativeHeight;
    const resizeMode =
      isNative && !choice.isCropped ? "none" : "crop-and-scale";
    const keptRate = kept == null ? null : Number(kept.settings.frameRate);
    const frameRate = clamp(
      idealRate ?? keptRate ?? choice.region.rate.max,
      choice.region.rate,
    );
    const { device } = choice;
    const score =
      distance(width, numberRange(constraints.width).ideal) +
      distance(height, numberRange(constraints.height).ideal) +
      distance(width / height, numberRange(constraints.aspectRatio).ideal) +
      distance(frameRate, idealRate) +
      mismatch(resizeMode, choices(constraints.resizeMode).ideal) +
      mismatch(device.facing, choices(constraints.facingMode).ideal) +
      mismatch(device.deviceId, choices(constraints.deviceId).ideal) +
      mismatch(device.groupId, choices(constraints.groupId).ideal);
    const fallback =
      distance(width, defaultWidth) + distance(height, defaultHeight);
    scored.push([
      {
        device,
        native: choice.native,
        settings: {
          aspectRatio: width / height,
          deviceId: device.deviceId,
          ...(device.facing !== "" && { facingMode: device.facing }),
          frameRate,
          groupId: device.groupId,
          height,
          resizeMode,
          width,
        },
        request: {
          width,
          height,
          sourceWidth: nativeWidth ?? width,
          sourceHeight: nativeHeight ?? height,
          frameRate,
          sampleRate: 0,
          channelCount: 0,
          isProcessed: false,
        },
        constraints,
      },
      [score, fallback, choice.isCropped ? 1 : 0],
    ]);
  }
  const chosen = best(scored);
  if (chosen == null) throw new OverconstrainedError("width", "");
  return chosen;
}

function audioChoices(devices: Array<Device>): Array<AudioChoice> {
  const found: Array<AudioChoice> = [];
  for (const device of devices) {
    const [rate = PROCESSED_RATE, channels = 1] = device.formats[0] ?? [];
    for (const mask of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const isProcessed = mask !== 7;
      const fixedRate = isProcessed ? PROCESSED_RATE : rate;
      found.push({
        device,
        flags: {
          echoCancellation: (mask & 4) === 0,
          autoGainControl: (mask & 2) === 0,
          noiseSuppression: (mask & 1) === 0,
        },
        rate: { min: fixedRate, max: fixedRate },
        channels: { min: isProcessed ? 1 : channels, max: channels },
      });
    }
  }
  return found;
}

function audioScore(
  device: Device,
  flags: Record<string, boolean>,
  constraints: Dict,
  [sampleRate = 0, channelCount = 0]: Array<number>,
): number {
  let score =
    distance(sampleRate, numberRange(constraints.sampleRate).ideal) +
    distance(channelCount, numberRange(constraints.channelCount).ideal) +
    distance(LATENCY, numberRange(constraints.latency).ideal) +
    distance(SAMPLE_SIZE, numberRange(constraints.sampleSize).ideal) +
    mismatch(device.deviceId, choices(constraints.deviceId).ideal) +
    mismatch(device.groupId, choices(constraints.groupId).ideal);
  for (const [key, value] of Object.entries(flags))
    score += mismatch(value, flag(constraints[key]).ideal);
  return score;
}

function audioFallback(
  flags: Record<string, boolean>,
  kept: Selected | null,
): number {
  const isEchoCancelled = flags.echoCancellation === true;
  const preferred = kept?.settings ?? {
    echoCancellation: true,
    autoGainControl: isEchoCancelled,
    noiseSuppression: isEchoCancelled,
  };
  let fallback = 0;
  for (const [key, value] of Object.entries(flags))
    if (value !== preferred[key])
      fallback += key === "echoCancellation" ? 4 : 1;
  return fallback;
}

function selectAudio(
  devices: Array<Device>,
  constraints: Dict,
  kept: Selected | null = null,
): Selected {
  const { found, failed } = narrowAdvanced(
    () => audioChoices(devices),
    constraints,
    AUDIO_ORDER,
    canApplyAudio,
  );
  if (failed != null) throw new OverconstrainedError(failed, "");
  const idealChannels = numberRange(constraints.channelCount).ideal;
  const keptChannels = kept == null ? null : Number(kept.settings.channelCount);
  const scored: Array<[Selected, Array<number>]> = [];
  for (const { device, flags, rate, channels } of found) {
    const sampleRate = rate.min;
    const channelCount = clamp(
      idealChannels ?? keptChannels ?? channels.min,
      channels,
    );
    scored.push([
      {
        device,
        native: [],
        settings: {
          ...flags,
          channelCount,
          deviceId: device.deviceId,
          groupId: device.groupId,
          latency: LATENCY,
          sampleRate,
          sampleSize: SAMPLE_SIZE,
          voiceIsolation: false,
        },
        request: {
          width: 0,
          height: 0,
          sourceWidth: 0,
          sourceHeight: 0,
          frameRate: 0,
          sampleRate,
          channelCount,
          isProcessed: Object.values(flags).includes(true),
        },
        constraints,
      },
      [
        audioScore(device, flags, constraints, [sampleRate, channelCount]),
        audioFallback(flags, kept),
      ],
    ]);
  }
  const chosen = best(scored);
  if (chosen == null) throw new OverconstrainedError("deviceId", "");
  return chosen;
}

function capabilities(device: Device, isTrack: boolean): Dict {
  if (device.kind === "videoinput") {
    let width = 0;
    let height = 0;
    let rate = 0;
    for (const [w = 0, h = 0, r = 0] of device.formats) {
      width = Math.max(width, w);
      height = Math.max(height, h);
      rate = Math.max(rate, r);
    }
    return {
      aspectRatio: { max: width, min: 1 / height },
      deviceId: device.deviceId,
      facingMode: device.facing === "" ? [] : [device.facing],
      frameRate: { max: rate, min: isTrack ? 0 : 1 },
      groupId: device.groupId,
      height: { max: height, min: 1 },
      resizeMode: ["none", "crop-and-scale"],
      width: { max: width, min: 1 },
    };
  }
  const [rate = PROCESSED_RATE, channels = 1] = device.formats[0] ?? [];
  const isAndroid =
    tracks().isFakeCapture !== true && nativeHost()?.platform === "android";
  const audio: Dict = {
    autoGainControl: [true, false],
    deviceId: device.deviceId,
    echoCancellation: isAndroid ? [true, false] : [...ECHO_CANCELLATION],
    groupId: device.groupId,
    noiseSuppression: [true, false],
    sampleSize: { max: SAMPLE_SIZE, min: SAMPLE_SIZE },
    voiceIsolation: isAndroid ? [true, false] : [false],
  };
  if (!isTrack) return audio;
  return {
    ...audio,
    channelCount: { max: channels, min: 1 },
    latency: isAndroid
      ? { max: ANDROID_LATENCY.max, min: ANDROID_LATENCY.min }
      : { max: LATENCY, min: LATENCY },
    sampleRate: {
      max: Math.max(rate, PROCESSED_RATE),
      min: Math.min(rate, PROCESSED_RATE),
    },
  };
}

function normalized(constraints: Dict): Dict {
  const out: Dict = {};
  const keys = Object.keys(constraints).toSorted((first, second) =>
    first.localeCompare(second),
  );
  for (const key of keys) {
    const value = constraints[key];
    if (value === undefined) continue;
    const isIdealOnly =
      key !== "advanced" &&
      isObject(value) &&
      !Array.isArray(value) &&
      Object.keys(value).length === 1 &&
      value.ideal !== undefined;
    out[key] = isIdealOnly ? value.ideal : value;
  }
  return out;
}

async function hashed(raw: string): Promise<string> {
  if (["", "default", "communications"].includes(raw)) return raw;
  const bytes = new TextEncoder().encode(`nativium:${raw}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  let text = "";
  for (const byte of digest) text += byte.toString(16).padStart(2, "0");
  return text;
}

async function devices(): Promise<Array<Device>> {
  const found: Array<Device> = [];
  for (const device of listed())
    found.push({
      ...device,
      deviceId: await hashed(device.id),
      groupId: await hashed(device.group),
    });
  return found;
}

const PERMISSIONS: Record<string, string> = {
  audioinput: "microphone",
  audiooutput: "microphone",
  videoinput: "camera",
};

const infos = slotted<{
  deviceId: string;
  kind: string;
  label: string;
  groupId: string;
  device: Device | null;
}>();

export class MediaDeviceInfo {
  constructor(token?: symbol) {
    if (token !== INTERNAL) throw new TypeError("Illegal constructor");
  }

  get deviceId(): string {
    return infos.slot(this).deviceId;
  }

  get kind(): string {
    return infos.slot(this).kind;
  }

  get label(): string {
    return infos.slot(this).label;
  }

  get groupId(): string {
    return infos.slot(this).groupId;
  }

  toJSON(): Dict {
    const { deviceId, kind, label, groupId } = infos.slot(this);
    return { deviceId, kind, label, groupId };
  }
}
idl(MediaDeviceInfo);

export class InputDeviceInfo extends MediaDeviceInfo {
  getCapabilities(): Dict {
    const { device } = infos.slot(this);
    return device == null ? {} : capabilities(device, false);
  }
}
idl(InputDeviceInfo);

function info(kind: string, device: Device | null): MediaDeviceInfo {
  const made = kind.endsWith("input")
    ? new InputDeviceInfo(INTERNAL)
    : new MediaDeviceInfo(INTERNAL);
  infos.slots.set(made, {
    deviceId: device?.deviceId ?? "",
    kind,
    label: device?.label ?? "",
    groupId: device?.groupId ?? "",
    device,
  });
  return made;
}

function captureTrack(selected: Selected, id: number): MediaStreamTrack {
  const init = (current: Selected): TrackInit => ({
    label: current.device.label,
    settings: () => {
      const settings = { ...current.device.settings, ...current.settings };
      if (!turned.has(id)) return settings;
      const { width, height } = settings;
      return {
        ...settings,
        width: height,
        height: width,
        aspectRatio: Number(height) / Number(width),
      };
    },
    capabilities: () => ({
      ...current.device.capabilities,
      ...capabilities(current.device, true),
    }),
    cloned: () => init({ ...current }),
    constraints: normalized(current.constraints),
    apply: (given) => {
      if (hasLongString(given))
        throw new OverconstrainedError("", "Cannot parse constraints");
      try {
        Object.assign(
          current,
          current.device.kind === "videoinput"
            ? selectVideo([current.device], given, current)
            : selectAudio([current.device], given, current),
        );
        if (current.device.kind === "videoinput")
          reconfigure(id, current.request);
      } catch (error) {
        if (error instanceof OverconstrainedError)
          throw new OverconstrainedError(
            error.constraint,
            "Cannot satisfy constraints",
          );
        throw error;
      }
      return normalized(given);
    },
  });
  return trackFromHost(id, init({ ...selected }));
}

function requested(value: unknown, name: string): Dict | null {
  if (value === undefined || value === false) return null;
  if (value === true) return {};
  if (isObject(value)) return value;
  throw new TypeError(
    `${PREFIX}Failed to read the '${name}' property from 'MediaStreamConstraints': The provided value is not of type '(boolean or MediaTrackConstraints)'.`,
  );
}

function select(
  found: Array<Device>,
  audio: Dict | null,
  video: Dict | null,
): Array<Selected> {
  const picks: Array<Selected> = [];
  for (const [kind, wanted] of [
    ["audioinput", audio],
    ["videoinput", video],
  ] as const) {
    if (wanted == null) continue;
    const ofKind = found.filter((device) => device.kind === kind);
    if (ofKind.length === 0)
      throw new DOMException("Requested device not found", "NotFoundError");
    const pick =
      kind === "audioinput"
        ? selectAudio(ofKind, wanted)
        : selectVideo(ofKind, wanted);
    const mode = echoMode(wanted.echoCancellation);
    if (
      kind === "audioinput" &&
      mode != null &&
      pick.settings.echoCancellation === true
    )
      pick.settings.echoCancellation = mode;
    picks.push(pick);
  }
  return picks;
}

const mediaDevices = slotted<{ known: string | null }>();

export class MediaDevices extends EventTarget {
  declare ondevicechange: ((event: Event) => void) | null;

  constructor(token?: symbol) {
    if (token !== INTERNAL) throw new TypeError("Illegal constructor");
    super();
    mediaDevices.slots.set(this, { known: null });
  }

  async enumerateDevices(): Promise<Array<MediaDeviceInfo>> {
    mediaDevices.slot(this);
    const found = await devices();
    const granted = new Map<string, boolean>();
    for (const name of ["camera", "microphone"])
      granted.set(name, (await sourceState(name, "prompt")) === "granted");
    const out: Array<MediaDeviceInfo> = [];
    for (const kind of ["audioinput", "videoinput", "audiooutput"]) {
      const ofKind = found.filter((device) => device.kind === kind);
      if (ofKind.length === 0) continue;
      if (granted.get(PERMISSIONS[kind] ?? "") === true)
        for (const device of ofKind) out.push(info(kind, device));
      else out.push(info(kind, null));
    }
    return out;
  }

  getSupportedConstraints(): Record<string, boolean> {
    mediaDevices.slot(this);
    const out: Record<string, boolean> = {};
    for (const name of SUPPORTED) out[name] = true;
    return out;
  }

  async getUserMedia(constraints: unknown = {}): Promise<MediaStream> {
    mediaDevices.slot(this);
    if (!isObject(constraints))
      throw new TypeError(
        `${PREFIX}The provided value is not of type 'MediaStreamConstraints'.`,
      );
    const audio = requested(constraints.audio, "audio");
    const video = requested(constraints.video, "video");
    if (audio == null && video == null)
      throw new TypeError(
        `${PREFIX}At least one of audio and video must be requested`,
      );
    if (hasLongString(audio) || hasLongString(video))
      throw new TypeError(`${PREFIX}Constraint string too long.`);
    useFamily("media-capture");
    if (audio != null) await ensurePermission("microphone");
    if (video != null) await ensurePermission("camera");
    const picks = select(await devices(), audio, video);
    const opened: Array<MediaStreamTrack> = [];
    for (const pick of picks) {
      const id = open(pick.device, pick.request);
      if (id === 0) {
        for (const track of opened) track.stop();
        const kind: Kind =
          pick.device.kind === "videoinput" ? "video" : "audio";
        throw new DOMException(
          `Could not start ${kind} source`,
          "NotReadableError",
        );
      }
      opened.push(captureTrack(pick, id));
    }
    return new MediaStream(opened);
  }
}
withEventHandlers(MediaDevices, ["devicechange"]);
idl(MediaDevices);

const installed: { devices: MediaDevices | null } = { devices: null };

function watch(target: MediaDevices): void {
  if (!hasCapture()) return;
  Capture.on("changed", () => {
    void devices().then((list) => {
      const known = JSON.stringify(
        list.map((device) => [device.kind, device.deviceId, device.label]),
      );
      const slot = mediaDevices.slot(target);
      const isChanged = slot.known != null && slot.known !== known;
      slot.known = known;
      if (!isChanged) return;
      const event = new Event("devicechange");
      trust(event);
      dispatch(target, event);
    });
  });
}

function permissions(found: TrackHost): void {
  const ask = async (
    name: string,
    isAsking: boolean,
  ): Promise<"granted" | "denied" | "prompt"> => {
    if (found.isFakeCapture === true) return "granted";
    if (!hasCapture() || (name !== "camera" && name !== "microphone"))
      return "denied";
    const state = await Capture.permission(name, isAsking);
    if (state === "granted") grantMediaAccess();
    return state;
  };
  for (const name of ["camera", "microphone"]) {
    registerPermission(name, {
      state: async () => ask(name, false),
      request: async () => ask(name, true),
    });
    if (found.isFakeCapture !== true && hasCapture()) void ask(name, false);
  }
}

export function getMediaDevices(): MediaDevices {
  if (installed.devices != null) return installed.devices;
  const made = new MediaDevices(INTERNAL);
  installed.devices = made;
  const found = (globalThis as { __nativium?: { tracks?: TrackHost } })
    .__nativium?.tracks;
  if (found != null) {
    permissions(found);
    watch(made);
  }
  return made;
}
