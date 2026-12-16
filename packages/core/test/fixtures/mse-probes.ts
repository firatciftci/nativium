export type MseFixtures = { video: Array<string>; audio: Array<string> };

export function mseTypes(): Record<string, boolean> {
  const types = [
    'video/mp4; codecs="avc1.42E01E"',
    'video/mp4; codecs="avc1.4d401f"',
    'video/mp4; codecs="avc1.42E01E,mp4a.40.2"',
    'audio/mp4; codecs="mp4a.40.2"',
    'audio/mp4; codecs="mp4a.40.5"',
    'video/mp4; codecs="avc3.42E01E"',
    "video/mp4",
    "audio/mp4",
    'video/mp4; codecs="bogus"',
    "video/x-unknown",
    "",
    "text/plain",
  ];
  const results: Record<string, boolean> = {};
  for (const type of types) results[type] = MediaSource.isTypeSupported(type);
  return results;
}

export async function mseSurface(): Promise<Array<unknown>> {
  const log: Array<unknown> = [];
  const attempt = (label: string, run: () => unknown): void => {
    try {
      log.push([label, run()]);
    } catch (error) {
      const failure = error as { name: string; message: string };
      log.push([label, failure.name, failure.message]);
    }
  };
  const source = new MediaSource();
  log.push(
    ["initial", source.readyState, source.duration],
    ["buffers", source.sourceBuffers.length],
    ["active", source.activeSourceBuffers.length],
  );
  attempt("add closed", () =>
    source.addSourceBuffer('video/mp4; codecs="avc1.42E01E"'),
  );
  attempt("end closed", () => {
    source.endOfStream();
  });
  attempt("duration closed", () => {
    source.duration = 5;
  });
  attempt("live closed", () => {
    source.setLiveSeekableRange(0, 1);
  });
  const video = document.createElement("video");
  video.src = URL.createObjectURL(source);
  await new Promise((resolve) => {
    source.addEventListener("sourceopen", resolve, { once: true });
  });
  log.push(["open", source.readyState, source.duration, video.readyState]);
  attempt("add empty", () => source.addSourceBuffer(""));
  attempt("add unsupported", () => source.addSourceBuffer("video/x-unknown"));
  attempt("duration negative", () => {
    source.duration = -1;
  });
  attempt("duration nan", () => {
    source.duration = NaN;
  });
  attempt("live inverted", () => {
    source.setLiveSeekableRange(2, 1);
  });
  attempt("live negative", () => {
    source.setLiveSeekableRange(-1, 1);
  });
  const buffer = source.addSourceBuffer('video/mp4; codecs="avc1.42E01E"');
  log.push([
    "buffer",
    buffer.mode,
    buffer.updating,
    buffer.timestampOffset,
    buffer.appendWindowStart,
    buffer.appendWindowEnd,
    buffer.buffered.length,
    source.sourceBuffers.length,
    source.activeSourceBuffers.length,
    source.sourceBuffers[0] === buffer,
  ]);
  attempt("mode", () => {
    buffer.mode = "sequence";
    return buffer.mode;
  });
  buffer.mode = "segments";
  attempt("window start", () => {
    buffer.appendWindowStart = -1;
  });
  attempt("window end", () => {
    buffer.appendWindowEnd = 0;
  });
  attempt("remove empty", () => {
    buffer.remove(0, 0);
  });
  attempt("remove before duration", () => {
    buffer.remove(0, 1);
  });
  attempt("change type", () => {
    buffer.changeType("");
  });
  attempt("change unsupported", () => {
    buffer.changeType("video/x-unknown");
  });
  attempt("append detached", () => {
    buffer.appendBuffer(new ArrayBuffer(0));
    return buffer.updating;
  });
  attempt("append while updating", () => {
    buffer.appendBuffer(new ArrayBuffer(0));
  });
  attempt("duration while updating", () => {
    source.duration = 3;
  });
  attempt("abort", () => {
    buffer.abort();
    return buffer.updating;
  });
  attempt("remove buffer", () => {
    source.removeSourceBuffer(buffer);
    return source.sourceBuffers.length;
  });
  attempt("remove again", () => {
    source.removeSourceBuffer(buffer);
  });
  attempt("append removed", () => {
    buffer.appendBuffer(new ArrayBuffer(0));
  });
  attempt("buffered removed", () => buffer.buffered.length);
  log.push(
    [
      "canConstructInDedicatedWorker",
      Reflect.get(MediaSource, "canConstructInDedicatedWorker"),
    ],
    [
      "names",
      Object.prototype.toString.call(source),
      Object.prototype.toString.call(source.sourceBuffers),
      Object.prototype.toString.call(buffer),
    ],
  );
  return log;
}

export async function msePlayback(
  fixtures: MseFixtures,
): Promise<Array<unknown>> {
  const log: Array<unknown> = [];
  const events: Array<string> = [];
  const bytes = (text: string): Uint8Array<ArrayBuffer> =>
    Uint8Array.from(atob(text), (character) => character.codePointAt(0) ?? 0);
  const round = (value: number): number =>
    Number.isFinite(value) ? Math.round(value * 1e4) / 1e4 : value;
  const ranges = (list: TimeRanges): Array<Array<number>> => {
    const out: Array<Array<number>> = [];
    for (let index = 0; index < list.length; index += 1)
      out.push([round(list.start(index)), round(list.end(index))]);
    return out;
  };
  const source = new MediaSource();
  const video = document.createElement("video");
  video.muted = true;
  for (const type of [
    "loadstart",
    "durationchange",
    "loadedmetadata",
    "loadeddata",
    "canplay",
    "canplaythrough",
    "resize",
    "emptied",
    "abort",
    "error",
  ])
    video.addEventListener(type, () => {
      events.push(`video ${type}`);
    });
  for (const type of ["sourceopen", "sourceended", "sourceclose"])
    source.addEventListener(type, () => {
      events.push(`source ${type}`);
    });
  const fired = async (
    target: EventTarget,
    type: string,
    count = 1,
  ): Promise<void> => {
    const name = `${target === video ? "video" : "source"} ${type}`;
    const deadline = Date.now() + 5000;
    while (
      events.filter((event) => event === name).length < count &&
      Date.now() < deadline
    )
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
  };
  const url = URL.createObjectURL(source);
  video.src = url;
  log.push(["attached", source.readyState, video.networkState]);
  await new Promise((resolve) => {
    source.addEventListener("sourceopen", resolve, { once: true });
  });
  const tracks = source.addSourceBuffer('video/mp4; codecs="avc1.42E01E"');
  const sound = source.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"');
  source.sourceBuffers.addEventListener("addsourcebuffer", () => {
    log.push(["addsourcebuffer"]);
  });
  for (const [name, buffer] of [
    ["video", tracks],
    ["audio", sound],
  ] as const)
    for (const type of ["updatestart", "update", "updateend", "error", "abort"])
      buffer.addEventListener(type, () => {
        log.push([`${name} ${type}`, buffer.updating]);
      });
  const append = async (
    buffer: SourceBuffer,
    data: Uint8Array<ArrayBuffer>,
  ): Promise<void> => {
    const done = new Promise((resolve) => {
      buffer.addEventListener("updateend", resolve, { once: true });
    });
    buffer.appendBuffer(data);
    log.push(["appending", buffer.updating]);
    await done;
  };
  const settle = async (): Promise<void> => {
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
  };
  const [videoInit = "", ...videoParts] = fixtures.video;
  const [audioInit = "", ...audioParts] = fixtures.audio;
  await append(tracks, bytes(videoInit));
  log.push([
    "video init",
    round(source.duration),
    video.readyState,
    source.activeSourceBuffers.length,
    video.videoWidth,
    video.videoHeight,
  ]);
  await append(sound, bytes(audioInit));
  try {
    source.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"');
    log.push(["third buffer"]);
  } catch (error) {
    const failure = error as { name: string; message: string };
    log.push(["third buffer", failure.name, failure.message]);
  }
  await fired(video, "loadedmetadata");
  log.push([
    "audio init",
    round(source.duration),
    video.readyState,
    source.activeSourceBuffers.length,
    video.videoWidth,
    video.videoHeight,
  ]);
  source.duration = 2;
  log.push(["duration set", round(video.duration)]);
  for (const part of videoParts) await append(tracks, bytes(part));
  log.push(["video parts", ranges(tracks.buffered), ranges(video.buffered)]);
  for (const part of audioParts) await append(sound, bytes(part));
  await fired(video, "canplaythrough");
  log.push([
    "audio parts",
    ranges(sound.buffered),
    ranges(video.buffered),
    video.readyState,
    ranges(video.seekable),
  ]);
  tracks.remove(1, 2);
  log.push(["removing", tracks.updating]);
  await new Promise((resolve) => {
    tracks.addEventListener("updateend", resolve, { once: true });
  });
  await settle();
  log.push(["removed", ranges(tracks.buffered), ranges(video.buffered)]);
  tracks.timestampOffset = 10;
  await append(tracks, bytes(videoParts[0] ?? ""));
  log.push(["offset", ranges(tracks.buffered), round(source.duration)]);
  tracks.timestampOffset = 0;
  tracks.appendWindowEnd = 0.5;
  await append(tracks, bytes(videoParts[0] ?? ""));
  log.push(["window", ranges(tracks.buffered)]);
  source.endOfStream();
  log.push([
    "ended",
    source.readyState,
    round(source.duration),
    round(video.duration),
    ranges(video.buffered),
  ]);
  await fired(source, "sourceended");
  tracks.appendWindowEnd = Infinity;
  await append(tracks, bytes(videoParts[1] ?? ""));
  log.push(["reopened", source.readyState]);
  const garbage = new Promise((resolve) => {
    sound.addEventListener("updateend", resolve, { once: true });
  });
  sound.appendBuffer(new Uint8Array([0, 0, 0, 8, 0x6a, 0x75, 0x6e, 0x6b, 1]));
  await garbage;
  await fired(video, "error");
  await fired(source, "sourceended", 2);
  log.push([
    "garbage",
    source.readyState,
    video.error?.code ?? null,
    video.error?.message ?? null,
  ]);
  video.removeAttribute("src");
  video.load();
  await fired(video, "emptied");
  await fired(source, "sourceclose");
  log.push([
    "detached",
    source.readyState,
    source.sourceBuffers.length,
    Number.isNaN(source.duration),
  ]);
  URL.revokeObjectURL(url);
  const durationChanges = events.filter(
    (event) => event === "video durationchange",
  ).length;
  return [
    ...log,
    ["events", events.filter((event) => event !== "video durationchange")],
    ["durationchanges", durationChanges],
  ];
}
