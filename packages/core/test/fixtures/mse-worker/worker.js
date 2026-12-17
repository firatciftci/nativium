const log = [];
const attempt = (label, run) => {
  try {
    log.push([label, run()]);
  } catch (error) {
    log.push([label, error.name, error.message]);
  }
};
const round = (value) =>
  Number.isFinite(value) ? Math.round(value * 1e4) / 1e4 : value;
const ranges = (list) => {
  const out = [];
  for (let index = 0; index < list.length; index += 1)
    out.push([round(list.start(index)), round(list.end(index))]);
  return out;
};
const bytes = (text) =>
  Uint8Array.from(atob(text), (character) => character.codePointAt(0));

for (const name of [
  "MediaSource",
  "SourceBuffer",
  "SourceBufferList",
  "MediaSourceHandle",
  "MediaCapabilities",
  "TimeRanges",
])
  attempt(`type ${name}`, () => typeof globalThis[name]);
attempt("navigator", () => String(navigator.mediaCapabilities));
attempt(
  "navigator same",
  () => navigator.mediaCapabilities === navigator.mediaCapabilities,
);
attempt("can construct", () => MediaSource.canConstructInDedicatedWorker);
attempt("supported", () =>
  MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E"'),
);
attempt("handle constructor", () => new MediaSourceHandle());
const probe = new MediaSource();
attempt("handle", () => String(probe.handle));
attempt("handle same", () => probe.handle === probe.handle);
attempt("handle keys", () => Object.keys(probe.handle));
attempt("clone", () => structuredClone(probe.handle));
attempt("post untransferred", () => postMessage(probe.handle));
attempt("clone transferred", () =>
  String(structuredClone(probe.handle, { transfer: [probe.handle] })),
);
attempt("clone again", () =>
  structuredClone(probe.handle, { transfer: [probe.handle] }),
);
attempt("post detached", () => postMessage(probe.handle, [probe.handle]));

const source = new MediaSource();
for (const type of ["sourceopen", "sourceended", "sourceclose"])
  source.addEventListener(type, () => {
    log.push([`source ${type}`, source.readyState]);
  });
const handle = source.handle;
postMessage({ handle }, [handle]);
log.push(["posted", source.readyState, source.handle === handle]);

onmessage = async (event) => {
  const { fixtures, end, finish } = event.data;
  if (finish) {
    log.push(["final", source.readyState]);
    postMessage({ log });
    return;
  }
  if (end) {
    source.endOfStream();
    log.push(["ended", source.readyState, round(source.duration)]);
    postMessage({ ended: true });
    return;
  }
  if (source.readyState !== "open")
    await new Promise((resolve) => {
      source.addEventListener("sourceopen", resolve, { once: true });
    });
  const video = source.addSourceBuffer('video/mp4; codecs="avc1.42E01E"');
  const audio = source.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"');
  const append = async (buffer, data) => {
    const done = new Promise((resolve) => {
      buffer.addEventListener("updateend", resolve, { once: true });
    });
    buffer.appendBuffer(data);
    await done;
  };
  for (const part of fixtures.video) await append(video, bytes(part));
  for (const part of fixtures.audio) await append(audio, bytes(part));
  log.push([
    "appended",
    round(source.duration),
    ranges(video.buffered),
    ranges(audio.buffered),
    Object.prototype.toString.call(video.buffered),
    source.activeSourceBuffers.length,
  ]);
  postMessage({ appended: true });
};
