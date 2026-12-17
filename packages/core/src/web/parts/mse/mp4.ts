export type Mp4Track = {
  id: number;
  kind: "audio" | "video";
  codec: string;
  timescale: number;
  config: Uint8Array;
  width: number;
  height: number;
  channels: number;
  sampleRate: number;
};

export type Mp4Init = { tracks: Array<Mp4Track>; duration: number };

export type Mp4Sample = {
  track: number;
  dts: number;
  pts: number;
  duration: number;
  isSync: boolean;
  data: Uint8Array;
};

export type Mp4Defaults = Map<
  number,
  { duration: number; size: number; flags: number }
>;

export type Box = { type: string; start: number; end: number; body: number };

const VIDEO_ENTRIES = new Set(["avc1", "avc3", "hvc1", "hev1", "vp09", "av01"]);
const VIDEO_CONFIGS = new Set(["avcC", "hvcC", "vpcC", "av1C"]);
const AUDIO_ENTRIES = new Set(["mp4a", "Opus", "fLaC", "ac-3", "ec-3"]);
const AUDIO_CONFIGS = new Set(["esds", "dOps", "dfLa", "dac3", "dec3"]);
const AUDIO_CODECS = new Map([
  ["Opus", "opus"],
  ["fLaC", "flac"],
]);

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function fourcc(bytes: Uint8Array, at: number): string {
  return String.fromCodePoint(...bytes.subarray(at, at + 4));
}

export function boxes(
  bytes: Uint8Array,
  start = 0,
  end = bytes.length,
): { found: Array<Box>; rest: number } {
  const view = viewOf(bytes);
  const found: Array<Box> = [];
  let at = start;
  while (at + 8 <= end) {
    let size = view.getUint32(at);
    let body = at + 8;
    if (size === 1) {
      if (at + 16 > end) break;
      size = Number(view.getBigUint64(at + 8));
      body = at + 16;
    } else if (size === 0) size = end - at;
    if (size < body - at) throw new Error("box size");
    if (at + size > end) break;
    found.push({
      type: fourcc(bytes, at + 4),
      start: at,
      end: at + size,
      body,
    });
    at += size;
  }
  return { found, rest: at };
}

function children(bytes: Uint8Array, box: Box, offset = 0): Array<Box> {
  return boxes(bytes, box.body + offset, box.end).found;
}

function child(bytes: Uint8Array, box: Box, type: string): Box | undefined {
  return children(bytes, box).find((item) => item.type === type);
}

function path(bytes: Uint8Array, box: Box, types: Array<string>): Box | null {
  let current: Box | undefined = box;
  for (const type of types) {
    if (current == null) return null;
    current = child(bytes, current, type);
  }
  return current ?? null;
}

function hex(value: number): string {
  return value.toString(16).padStart(2, "0");
}

function audioObjectType(bytes: Uint8Array, esds: Box): number {
  for (let at = esds.body + 4; at < esds.end - 1; at += 1) {
    if (bytes[at] !== 0x05) continue;
    let cursor = at + 1;
    while (((bytes[cursor] ?? 0) & 0x80) !== 0) cursor += 1;
    const type = (bytes[cursor + 1] ?? 0) >> 3;
    return type === 31
      ? 32 +
          ((((bytes[cursor + 1] ?? 0) & 7) << 3) |
            ((bytes[cursor + 2] ?? 0) >> 5))
      : type;
  }
  return 2;
}

type Entry = Omit<Mp4Track, "id" | "timescale">;

function videoEntry(bytes: Uint8Array, entry: Box): Entry {
  const view = viewOf(bytes);
  const config = children(bytes, entry, 78).find((box) =>
    VIDEO_CONFIGS.has(box.type),
  );
  const data =
    config == null ? new Uint8Array() : bytes.slice(config.body, config.end);
  const isAvc = entry.type.startsWith("avc") && data.length >= 4;
  return {
    kind: "video",
    codec: isAvc
      ? `${entry.type}.${hex(data[1] ?? 0)}${hex(data[2] ?? 0)}${hex(data[3] ?? 0)}`
      : entry.type,
    config: data,
    width: view.getUint16(entry.body + 24),
    height: view.getUint16(entry.body + 26),
    channels: 0,
    sampleRate: 0,
  };
}

function audioEntry(bytes: Uint8Array, entry: Box): Entry {
  const view = viewOf(bytes);
  const inner = children(bytes, entry, 28);
  const esds = inner.find((box) => box.type === "esds");
  const config = inner.find((box) => AUDIO_CONFIGS.has(box.type));
  return {
    kind: "audio",
    codec:
      entry.type === "mp4a"
        ? `mp4a.40.${esds == null ? 2 : audioObjectType(bytes, esds)}`
        : (AUDIO_CODECS.get(entry.type) ?? entry.type),
    config:
      config == null ? new Uint8Array() : bytes.slice(config.body, config.end),
    width: 0,
    height: 0,
    channels: view.getUint16(entry.body + 16),
    sampleRate: view.getUint32(entry.body + 24) >>> 16,
  };
}

function fullBoxValue(
  bytes: Uint8Array,
  box: Box,
  shortAt: number,
  longAt: number,
): number {
  const view = viewOf(bytes);
  return bytes[box.body] === 1
    ? Number(view.getBigUint64(box.body + longAt))
    : view.getUint32(box.body + shortAt);
}

function timescaleOf(bytes: Uint8Array, box: Box): number {
  return viewOf(bytes).getUint32(box.body + (bytes[box.body] === 1 ? 20 : 12));
}

function movieDuration(bytes: Uint8Array, moov: Box): number {
  const mvhd = child(bytes, moov, "mvhd");
  if (mvhd == null) return 0;
  const scale = timescaleOf(bytes, mvhd);
  if (scale <= 0) return 0;
  const length = fullBoxValue(bytes, mvhd, 16, 24);
  if (length !== 0xff_ff_ff_ff && length > 0) return length / scale;
  const mehd = path(bytes, moov, ["mvex", "mehd"]);
  return mehd == null ? 0 : fullBoxValue(bytes, mehd, 4, 4) / scale;
}

function trackOf(bytes: Uint8Array, trak: Box): Mp4Track | null {
  const tkhd = child(bytes, trak, "tkhd");
  const mdhd = path(bytes, trak, ["mdia", "mdhd"]);
  const stsd = path(bytes, trak, ["mdia", "minf", "stbl", "stsd"]);
  if (tkhd == null || mdhd == null || stsd == null) return null;
  const entry = children(bytes, stsd, 8)[0];
  if (entry == null) return null;
  const id = viewOf(bytes).getUint32(
    tkhd.body + (bytes[tkhd.body] === 1 ? 20 : 12),
  );
  const timescale = timescaleOf(bytes, mdhd);
  if (VIDEO_ENTRIES.has(entry.type))
    return { id, timescale, ...videoEntry(bytes, entry) };
  if (AUDIO_ENTRIES.has(entry.type))
    return { id, timescale, ...audioEntry(bytes, entry) };
  return null;
}

export function parseInit(bytes: Uint8Array, moov: Box): Mp4Init {
  const tracks: Array<Mp4Track> = [];
  for (const trak of children(bytes, moov)) {
    if (trak.type !== "trak") continue;
    const track = trackOf(bytes, trak);
    if (track != null) tracks.push(track);
  }
  return { tracks, duration: movieDuration(bytes, moov) };
}

export function trackDefaults(bytes: Uint8Array, moov: Box): Mp4Defaults {
  const view = viewOf(bytes);
  const defaults: Mp4Defaults = new Map();
  const mvex = child(bytes, moov, "mvex");
  if (mvex == null) return defaults;
  for (const trex of children(bytes, mvex))
    if (trex.type === "trex")
      defaults.set(view.getUint32(trex.body + 4), {
        duration: view.getUint32(trex.body + 12),
        size: view.getUint32(trex.body + 16),
        flags: view.getUint32(trex.body + 20),
      });
  return defaults;
}

const NON_SYNC = 0x00_01_00_00;

type Header = {
  track: number;
  base: number;
  duration: number;
  size: number;
  flags: number;
};

function fragmentHeader(
  bytes: Uint8Array,
  tfhd: Box,
  moof: Box,
  defaults: Mp4Defaults,
): Header {
  const view = viewOf(bytes);
  const flags = view.getUint32(tfhd.body) & 0xff_ff_ff;
  const track = view.getUint32(tfhd.body + 4);
  const fallback = defaults.get(track) ?? { duration: 0, size: 0, flags: 0 };
  const header: Header = { track, base: moof.start, ...fallback };
  let cursor = tfhd.body + 8;
  const read = (bit: number, bytesLong: number): number | null => {
    if ((flags & bit) === 0) return null;
    const value =
      bytesLong === 8
        ? Number(view.getBigUint64(cursor))
        : view.getUint32(cursor);
    cursor += bytesLong;
    return value;
  };
  header.base = read(0x1, 8) ?? header.base;
  read(0x2, 4);
  header.duration = read(0x8, 4) ?? header.duration;
  header.size = read(0x10, 4) ?? header.size;
  header.flags = read(0x20, 4) ?? header.flags;
  return header;
}

function sampleData(
  bytes: Uint8Array,
  offset: number,
  size: number,
): Uint8Array {
  if (offset + size > bytes.length) throw new Error("sample data");
  return bytes.subarray(offset, offset + size);
}

function runSamples(
  bytes: Uint8Array,
  trun: Box,
  header: Header,
  start: { dts: number; offset: number },
): { samples: Array<Mp4Sample>; dts: number; offset: number } {
  const view = viewOf(bytes);
  const flags = view.getUint32(trun.body) & 0xff_ff_ff;
  const count = view.getUint32(trun.body + 4);
  let at = trun.body + 8;
  const field = (bit: number, fallback: number, isSigned = false): number => {
    if ((flags & bit) === 0) return fallback;
    const value = isSigned ? view.getInt32(at) : view.getUint32(at);
    at += 4;
    return value;
  };
  let offset = start.offset;
  if ((flags & 0x1) !== 0) offset = header.base + field(0x1, 0, true);
  const first = field(0x4, -1);
  let { dts } = start;
  const samples: Array<Mp4Sample> = [];
  for (let index = 0; index < count; index += 1) {
    const duration = field(0x1_00, header.duration);
    const size = field(0x2_00, header.size);
    const sampleFlags = field(
      0x4_00,
      index === 0 && first >= 0 ? first : header.flags,
    );
    const composition = field(0x8_00, 0, true);
    samples.push({
      track: header.track,
      dts,
      pts: dts + composition,
      duration,
      isSync: (sampleFlags & NON_SYNC) === 0,
      data: sampleData(bytes, offset, size),
    });
    dts += duration;
    offset += size;
  }
  return { samples, dts, offset };
}

export function parseFragment(
  bytes: Uint8Array,
  moof: Box,
  defaults: Mp4Defaults,
): Array<Mp4Sample> {
  const samples: Array<Mp4Sample> = [];
  for (const traf of children(bytes, moof)) {
    const tfhd = traf.type === "traf" ? child(bytes, traf, "tfhd") : undefined;
    if (tfhd == null) continue;
    const header = fragmentHeader(bytes, tfhd, moof, defaults);
    const tfdt = child(bytes, traf, "tfdt");
    let position = {
      dts: tfdt == null ? 0 : fullBoxValue(bytes, tfdt, 4, 4),
      offset: header.base,
    };
    for (const trun of children(bytes, traf)) {
      if (trun.type !== "trun") continue;
      const run = runSamples(bytes, trun, header, position);
      samples.push(...run.samples);
      position = { dts: run.dts, offset: run.offset };
    }
  }
  return samples;
}
