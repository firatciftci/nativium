export const TYPES = [
  "",
  "video/webm",
  "video/webm;codecs=vp8",
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8,opus",
  'video/webm;codecs="vp8, opus"',
  "video/webm;codecs=h264",
  "video/webm;codecs=avc1",
  "video/webm;codecs=avc1.42E01E",
  "video/webm;codecs=av1",
  "video/webm;codecs=av01",
  "video/webm;codecs=pcm",
  "video/webm;codecs=opus",
  "video/webm;codecs=vp09.00.10.08",
  "video/webm;codecs=vp8.0",
  "video/webm;codecs=VP8",
  "VIDEO/WEBM",
  "audio/webm",
  "audio/webm;codecs=opus",
  "audio/webm;codecs=pcm",
  "audio/webm;codecs=vp8",
  "audio/webm;codecs=aac",
  "video/x-matroska",
  "video/x-matroska;codecs=avc1",
  "video/x-matroska;codecs=avc1,opus",
  "video/x-matroska;codecs=vp8",
  "video/x-matroska;codecs=hvc1",
  "video/mp4",
  "video/mp4;codecs=avc1",
  "video/mp4;codecs=avc1.42E01E",
  "video/mp4;codecs=avc1,mp4a.40.2",
  "video/mp4;codecs=avc3",
  "video/mp4;codecs=vp9",
  "video/mp4;codecs=vp09.00.10.08",
  "video/mp4;codecs=av01",
  "video/mp4;codecs=av01.0.04M.08",
  "video/mp4;codecs=mp4a.40.2",
  "video/mp4;codecs=opus",
  "video/mp4;codecs=hvc1",
  "video/mp4;codecs=hev1",
  "video/mp4;codecs=vp8",
  "video/mp4;codecs=mp4a",
  "video/mp4;codecs=aac",
  "audio/mp4",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4;codecs=opus",
  "audio/mp4;codecs=avc1",
  "audio/ogg",
  "audio/ogg;codecs=opus",
  "audio/wav",
  "audio/mpeg",
  "video/ogg",
  "text/plain",
  "video/webm;codecs=",
  "video/webm;",
  "video/webm;codecs=vp8;foo=bar",
  "video/webm ; codecs=vp8",
  'audio/webm;codecs="opus"',
  "video/webm;codecs=vp8,vp9",
  "video/webm;codecs=opus,opus",
  "audio/mp4;codecs=mp4a.40.5",
  "audio/mp4;codecs=mp4a.40.29",
  "video/mp4;codecs=avc1.640028",
  "video/mp4;codecs=avc1.4d401f",
  "audio/x-matroska",
  "audio/x-matroska;codecs=opus",
  "video/webm;codecs=h265",
  "video/mp4;codecs=flac",
  "audio/webm;codecs=flac",
  "video/mp4;codecs=avc1,opus",
  "video/webm;codecs=vp8,pcm",
  "video/webm;codecs=av1,opus",
  "video/mp4;codecs=av01,opus",
  "video/mp4;codecs=avc1.640028,mp4a.40.2",
  "video/webm;codecs=vp9,opus",
  "video/mp4;codecs=vp9,opus",
  "video/mp4;codecs=hvc1.1.6.L93.B0",
  "video/mp4;codecs=hev1.1.6.L93.B0",
  "video/webm;codecs=hvc1",
];

type MakeStream = (audio: boolean, video: boolean) => Promise<MediaStream>;

export function attempt(run: () => unknown): unknown {
  try {
    return run();
  } catch (error) {
    return `${(error as Error).name}: ${(error as Error).message}`;
  }
}

export async function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function surface(): Promise<unknown> {
  const make = Reflect.get(globalThis, "makeStream") as MakeStream;
  const log: Array<unknown> = [];
  log.push(TYPES.map((type) => MediaRecorder.isTypeSupported(type)));
  log.push(attempt(() => Reflect.construct(MediaRecorder, [])));
  log.push(attempt(() => Reflect.construct(MediaRecorder, [{}])));
  log.push(attempt(() => Reflect.apply(MediaRecorder, undefined, [])));
  log.push(attempt(() => MediaRecorder.length));
  log.push(Object.getOwnPropertyNames(MediaRecorder.prototype).sort());
  log.push(Object.getOwnPropertyNames(BlobEvent.prototype).sort());
  log.push([BlobEvent.length, String(MediaRecorder.prototype)]);
  const stream = await make(true, true);
  for (const options of [
    undefined,
    { mimeType: "audio/ogg" },
    { mimeType: "video/mp4;codecs=avc1.42E01E" },
    { audioBitrateMode: "bad" },
    { audioBitrateMode: "constant" },
    { bitsPerSecond: 1000 },
    { bitsPerSecond: 10_000_000 },
    { bitsPerSecond: -1 },
    { audioBitsPerSecond: 2 ** 32 + 5, videoBitsPerSecond: 2 ** 31 + 7 },
    { videoKeyFrameIntervalCount: 5, videoKeyFrameIntervalDuration: 10 },
  ])
    log.push(
      attempt(() => {
        const recorder = new MediaRecorder(stream, options);
        return [
          recorder.mimeType,
          recorder.state,
          recorder.videoBitsPerSecond,
          recorder.audioBitsPerSecond,
          Reflect.get(recorder, "audioBitrateMode"),
          recorder.stream === stream,
        ];
      }),
    );
  const recorder = new MediaRecorder(stream);
  for (const method of ["pause", "resume", "requestData", "stop"] as const)
    log.push(attempt(() => recorder[method]()));
  log.push(attempt(() => new MediaRecorder(new MediaStream()).start()));
  log.push(
    attempt(() =>
      new MediaRecorder(new MediaStream(stream.getVideoTracks()), {
        mimeType: "audio/webm",
      }).start(),
    ),
  );
  const blob = new Blob(["abc"], { type: "text/plain" });
  log.push(attempt(() => Reflect.construct(BlobEvent, ["x"])));
  log.push(attempt(() => new BlobEvent("x", {} as BlobEventInit)));
  log.push(
    attempt(() => new BlobEvent("x", { data: 5 } as unknown as BlobEventInit)),
  );
  log.push(attempt(() => new BlobEvent("x", { data: blob, timecode: NaN })));
  const event = new BlobEvent("x", {
    data: blob,
    bubbles: true,
    timecode: 12.5,
  });
  log.push([
    event.type,
    event.data === blob,
    event.timecode,
    event.bubbles,
    event.cancelable,
  ]);
  log.push(new BlobEvent("y", { data: blob }).timecode);
  for (const track of stream.getTracks()) track.stop();
  return log;
}

export async function record(
  stream: MediaStream,
  options: MediaRecorderOptions | undefined,
  script: (recorder: MediaRecorder) => Promise<void>,
): Promise<{ events: Array<string>; blobs: Array<Blob> }> {
  const recorder = new MediaRecorder(stream, options);
  const events: Array<string> = [];
  const blobs: Array<Blob> = [];
  for (const type of [
    "start",
    "stop",
    "pause",
    "resume",
    "error",
    "dataavailable",
  ])
    recorder.addEventListener(type, (event) => {
      let line = `${type} ${recorder.state} ${recorder.mimeType}`;
      if (event instanceof BlobEvent) {
        blobs.push(event.data);
        line += ` ${event.data.type} ${event.data.size > 0}`;
      }
      if (type === "error")
        line += ` ${(event as ErrorEvent).error?.name} ${(event as ErrorEvent).error?.message}`;
      events.push(line);
    });
  const done = new Promise<void>((resolve) => {
    recorder.addEventListener("stop", () => resolve());
  });
  await script(recorder);
  await done;
  return { events, blobs };
}

export async function sessions(): Promise<unknown> {
  const make = Reflect.get(globalThis, "makeStream") as MakeStream;
  const log: Array<unknown> = [];
  const cases: Array<[boolean, boolean, string | undefined]> = [
    [true, true, undefined],
    [false, true, undefined],
    [true, false, undefined],
    [true, true, "video/mp4"],
    [false, true, "video/mp4"],
    [true, false, "audio/mp4"],
    [true, true, "video/x-matroska"],
    [true, true, "video/webm;codecs=h264"],
    [true, true, "video/webm;codecs=vp9"],
    [true, true, "video/webm;codecs=av1"],
    [true, true, "video/webm;codecs=vp8,pcm"],
    [true, true, "video/mp4;codecs=avc1.42E01E,mp4a.40.2"],
    [true, true, "video/mp4;codecs=avc3"],
    [true, false, "video/webm"],
  ];
  for (const [audio, video, mimeType] of cases) {
    const stream = await make(audio, video);
    const options = mimeType == null ? undefined : { mimeType };
    const states: Array<unknown> = [];
    const { events } = await record(stream, options, async (recorder) => {
      recorder.start();
      states.push(
        recorder.state,
        recorder.mimeType,
        recorder.videoBitsPerSecond,
        recorder.audioBitsPerSecond,
      );
      await new Promise((resolve) => {
        recorder.addEventListener("start", resolve, { once: true });
        recorder.addEventListener("error", resolve, { once: true });
        setTimeout(resolve, 5000);
      });
      await wait(400);
      recorder.stop();
      states.push(recorder.state);
    });
    log.push([states, events]);
    for (const track of stream.getTracks()) track.stop();
  }
  return log;
}

export async function controls(): Promise<unknown> {
  const make = Reflect.get(globalThis, "makeStream") as MakeStream;
  const log: Array<unknown> = [];
  let stream = await make(true, true);
  let result = await record(stream, undefined, async (recorder) => {
    recorder.start(100_000);
    recorder.pause();
    recorder.pause();
    await wait(100);
    recorder.resume();
    recorder.resume();
    await wait(1000);
    recorder.requestData();
    await wait(200);
    recorder.stop();
  });
  log.push(result.events);
  for (const track of stream.getTracks()) track.stop();
  stream = await make(true, true);
  result = await record(stream, undefined, async (recorder) => {
    const started = new Promise((resolve) => {
      recorder.addEventListener("start", resolve, { once: true });
    });
    recorder.start();
    await Promise.all([started, wait(200)]);
    const track = stream.getAudioTracks()[0];
    if (track != null) stream.removeTrack(track);
  });
  log.push(result.events);
  for (const track of stream.getTracks()) track.stop();
  stream = await make(true, true);
  result = await record(stream, undefined, async (recorder) => {
    const started = new Promise((resolve) => {
      recorder.addEventListener("start", resolve, { once: true });
    });
    recorder.start();
    await Promise.all([started, wait(200)]);
    for (const track of stream.getTracks()) track.stop();
  });
  log.push(result.events);
  return log;
}

export async function slices(): Promise<unknown> {
  const make = Reflect.get(globalThis, "makeStream") as MakeStream;
  const stream = await make(true, true);
  const codes: Array<number> = [];
  const recorder = new MediaRecorder(stream);
  const enough = new Promise<void>((resolve) => {
    recorder.addEventListener("dataavailable", (event) => {
      codes.push(event.timecode);
      if (codes.length === 5) resolve();
    });
  });
  const done = new Promise((resolve) =>
    recorder.addEventListener("stop", resolve),
  );
  recorder.start(200);
  await Promise.race([enough, wait(20_000)]);
  const sliced = codes.slice(0, 5);
  recorder.stop();
  await done;
  for (const track of stream.getTracks()) track.stop();
  return [
    codes[0],
    sliced.length,
    codes.every(
      (code, index) => index === 0 || code >= (codes[index - 1] ?? 0),
    ),
    sliced.every(
      (code, index) => index === 0 || code - (codes[index - 1] ?? 0) >= 199,
    ),
  ];
}

export async function recordBytes([mimeType, timeslice]: readonly [
  string,
  number | null,
]): Promise<Array<number>> {
  const make = Reflect.get(globalThis, "makeStream") as MakeStream;
  const stream = await make(true, true);
  const { blobs } = await record(stream, { mimeType }, async (recorder) => {
    if (timeslice == null) recorder.start();
    else recorder.start(timeslice);
    await wait(1500);
    recorder.stop();
  });
  for (const track of stream.getTracks()) track.stop();
  const whole = new Blob(blobs);
  return [...new Uint8Array(await whole.arrayBuffer())];
}

type MakeCamera = () => { stream: MediaStream; turn: () => void };

export async function recordTurned(mimeType: string): Promise<Array<number>> {
  const camera = Reflect.get(globalThis, "makeCamera") as MakeCamera;
  const { stream, turn } = camera();
  const { blobs } = await record(stream, { mimeType }, async (recorder) => {
    const started = new Promise((resolve) => {
      recorder.addEventListener("start", resolve, { once: true });
    });
    recorder.start();
    await Promise.all([started, wait(700)]);
    turn();
    await wait(1000);
    recorder.stop();
  });
  for (const track of stream.getTracks()) track.stop();
  return [...new Uint8Array(await new Blob(blobs).arrayBuffer())];
}

export function drawnCamera(): ReturnType<MakeCamera> {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 480;
  const context = canvas.getContext("2d");
  let hue = 0;
  const draw = (): void => {
    if (context == null) return;
    context.fillStyle = `hsl(${hue} 80% 50%)`;
    context.fillRect(0, 0, canvas.width, canvas.height);
    hue += 3;
    requestAnimationFrame(draw);
  };
  draw();
  return {
    stream: canvas.captureStream(30),
    turn: () => {
      canvas.width = 480;
      canvas.height = 640;
    },
  };
}

export async function playWhole([bytes, type]: readonly [
  Array<number>,
  string,
]): Promise<[string, Array<string>]> {
  const video = document.createElement("video");
  video.muted = true;
  document.body.append(video);
  const sizes: Array<string> = [];
  const look = (): void => {
    const size = `${video.videoWidth}x${video.videoHeight}`;
    if (sizes.at(-1) !== size) sizes.push(size);
    video.requestVideoFrameCallback(look);
  };
  video.requestVideoFrameCallback(look);
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
  const ended = new Promise<string>((resolve) => {
    video.addEventListener("ended", () => resolve("ended"));
    video.addEventListener("error", () =>
      resolve(`error ${video.error?.code}`),
    );
    setTimeout(resolve, 10_000, "stuck");
  });
  video.src = url;
  await video.play().catch(() => {});
  const how = await ended;
  video.remove();
  URL.revokeObjectURL(url);
  return [how, sizes];
}

export async function playBytes([bytes, type]: readonly [
  Array<number>,
  string,
]): Promise<unknown> {
  const video = document.createElement("video");
  video.muted = true;
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
  video.src = url;
  const loaded = await new Promise<string>((resolve) => {
    video.addEventListener("loadeddata", () => resolve("loaded"));
    video.addEventListener("error", () =>
      resolve(`error ${video.error?.code} ${video.error?.message}`),
    );
  });
  if (loaded !== "loaded") return loaded;
  await video.play().catch(() => {});
  const isPlayed = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(resolve, 10_000, false);
    video.addEventListener("timeupdate", () => {
      if (video.currentTime <= 0) return;
      clearTimeout(timer);
      resolve(true);
    });
  });
  video.currentTime = 1e9;
  await new Promise((resolve) => setTimeout(resolve, 300));
  URL.revokeObjectURL(url);
  return [
    video.videoWidth,
    video.videoHeight,
    isPlayed,
    video.duration > 1,
    Number.isFinite(video.duration) || video.duration === Infinity,
  ];
}
