export async function streams(): Promise<unknown> {
  const make = Reflect.get(
    globalThis,
    "makeTrack",
  ) as () => Promise<MediaStreamTrack>;
  const log: Array<unknown> = [];
  const attempt = (run: () => unknown): unknown => {
    try {
      return run();
    } catch (error) {
      return `${(error as Error).name}: ${(error as Error).message}`;
    }
  };
  const tick = async (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, 50));
  const a = await make();
  const b = await make();
  log.push(attempt(() => Reflect.construct(MediaStreamTrack, [])));
  log.push([
    a.kind,
    a.readyState,
    a.enabled,
    a.muted,
    a.contentHint,
    a.id.length,
  ]);
  const stream = new MediaStream();
  const events: Array<string> = [];
  for (const type of ["active", "inactive", "addtrack", "removetrack"])
    stream.addEventListener(type, () => events.push(type));
  log.push([stream.active, stream.getTracks().length, stream.id.length]);
  stream.addTrack(a);
  stream.addTrack(a);
  log.push([stream.active, stream.getTracks().length]);
  await tick();
  log.push([...events]);
  const pair = new MediaStream([a, b, a]);
  const copy = new MediaStream(pair);
  log.push([
    pair.getTracks().length,
    copy.getTracks().length,
    copy.id !== pair.id,
  ]);
  log.push([
    pair.getTrackById(a.id) === a,
    pair.getTrackById("missing"),
    pair.getAudioTracks().length,
    pair.getVideoTracks().length,
  ]);
  log.push(
    attempt(() => new MediaStream(5 as unknown as Array<MediaStreamTrack>)),
  );
  log.push(
    attempt(() => new MediaStream([5] as unknown as Array<MediaStreamTrack>)),
  );
  log.push(attempt(() => stream.addTrack(5 as unknown as MediaStreamTrack)));
  log.push(
    attempt(() =>
      Reflect.apply(
        Reflect.get(stream, "getTrackById") as () => unknown,
        stream,
        [],
      ),
    ),
  );
  const clone = a.clone();
  log.push([clone.id !== a.id, clone.kind, clone.readyState, clone.enabled]);
  a.enabled = false;
  log.push([a.enabled, a.clone().enabled]);
  a.contentHint = "motion";
  a.contentHint = "music";
  log.push(a.contentHint);
  let ended = 0;
  a.addEventListener("ended", () => ended++);
  a.stop();
  a.stop();
  await tick();
  log.push([a.readyState, ended, stream.active, clone.readyState, pair.active]);
  log.push([...events]);
  stream.removeTrack(a);
  stream.removeTrack(a);
  log.push([stream.getTracks().length, stream.active]);
  const cloned = pair.clone();
  log.push([
    cloned.getTracks().length,
    cloned.active,
    cloned.getTracks().map((track) => track.readyState),
  ]);
  b.stop();
  clone.stop();
  await tick();
  log.push([pair.active, copy.active, [...events]]);
  for (const track of cloned.getTracks()) track.stop();
  return log;
}

export async function playback(): Promise<unknown> {
  const make = Reflect.get(
    globalThis,
    "makeTrack",
  ) as () => Promise<MediaStreamTrack>;
  const track = await make();
  const stream = new MediaStream([track]);
  const video = document.createElement("video");
  document.body.append(video);
  const events: Array<string> = [];
  const types = [
    "loadstart",
    "durationchange",
    "loadedmetadata",
    "loadeddata",
    "canplay",
    "canplaythrough",
    "play",
    "playing",
    "pause",
    "resize",
    "emptied",
    "suspend",
    "waiting",
    "abort",
    "error",
    "ended",
    "volumechange",
    "stalled",
  ];
  for (const type of types)
    video.addEventListener(type, () => {
      events.push(
        `${type} ${video.readyState} ${video.networkState} ${video.paused}`,
      );
    });
  let updates = 0;
  video.addEventListener("timeupdate", () => {
    updates += 1;
  });
  const before = [video.srcObject, video.networkState, video.readyState];
  video.muted = true;
  video.srcObject = stream;
  const assigned = [
    video.srcObject === stream,
    video.currentSrc,
    video.src,
    video.networkState,
    video.readyState,
  ];
  await new Promise((resolve) => setTimeout(resolve, 0));
  const tick = [video.networkState, video.readyState];
  await video.play();
  const played = [
    video.paused,
    video.readyState,
    video.networkState,
    video.duration,
    video.videoWidth,
    video.videoHeight,
  ];
  const deadline = performance.now() + 5000;
  await new Promise((resolve) => setTimeout(resolve, 300));
  const isWaiting = (): boolean =>
    (updates === 0 || video.currentTime === 0) && performance.now() < deadline;
  while (isWaiting()) await new Promise((resolve) => setTimeout(resolve, 50));
  const playing = [
    video.paused,
    video.readyState,
    video.networkState,
    video.duration,
    video.seekable.length,
    video.buffered.length,
    video.currentTime > 0,
    video.ended,
    video.preload,
    video.autoplay,
  ];
  let error = "";
  try {
    Reflect.set(video, "srcObject", {});
  } catch (error_) {
    error = `${(error_ as Error).name}: ${(error_ as Error).message}`;
  }
  video.pause();
  const paused = [video.paused, video.currentTime > 0];
  video.srcObject = null;
  const nulled = [video.networkState, video.readyState];
  await new Promise((resolve) => setTimeout(resolve, 50));
  const cleared = [
    video.networkState,
    video.readyState,
    video.videoWidth,
    Number.isNaN(video.duration),
    video.currentTime,
  ];
  track.stop();
  video.remove();
  return {
    before,
    assigned,
    tick,
    played,
    playing,
    error,
    paused,
    nulled,
    cleared,
    events,
    updates: updates > 0,
  };
}

export async function capture(): Promise<unknown> {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 32;
  const context = canvas.getContext("2d");
  const stream = canvas.captureStream(10);
  const [track] = stream.getVideoTracks();
  if (track == null || context == null) return "no track";
  const label = track.label;
  const named = (value: object): unknown =>
    JSON.parse(JSON.stringify(value).replaceAll(label, "label"));
  const describe = (): unknown => [
    track.kind,
    track.muted,
    track.readyState,
    track.enabled,
    track.contentHint,
    named(track.getSettings()),
    track.getConstraints(),
    named(track.getCapabilities()),
  ];
  const first = describe();
  const facts = [
    label.length,
    Object.prototype.toString.call(track),
    (track as unknown as { canvas: unknown }).canvas === canvas,
    typeof (track as unknown as { requestFrame: unknown }).requestFrame,
    stream.getTracks().length,
    stream.active,
  ];
  const events: Array<string> = [];
  for (const type of ["mute", "unmute", "ended"])
    track.addEventListener(type, () => events.push(type));
  context.fillStyle = "rgb(0 200 0)";
  context.fillRect(0, 0, 64, 32);
  await new Promise((resolve) => setTimeout(resolve, 300));
  canvas.width = 32;
  const resized = named(track.getSettings());
  const clone = track.clone();
  const cloned = [
    Object.prototype.toString.call(clone),
    (clone as unknown as { canvas: unknown }).canvas === canvas,
    clone.label === label,
  ];
  clone.stop();
  let error = "";
  try {
    canvas.captureStream(-1);
  } catch (error_) {
    error = `${(error_ as Error).name}: ${(error_ as Error).message}`;
  }
  const fallback = canvas.captureStream().getVideoTracks()[0];
  const unlimited = fallback?.getSettings().frameRate;
  fallback?.stop();
  track.stop();
  return { first, facts, events, resized, cloned, error, unlimited };
}

export async function devices(): Promise<unknown> {
  const log: Array<unknown> = [];
  const id = (value: unknown): unknown =>
    typeof value === "string" && value.length === 64 ? "hashed" : value;
  const plain = (value: unknown): unknown =>
    JSON.parse(JSON.stringify(value), (key, item: unknown) =>
      key === "deviceId" || key === "groupId" ? id(item) : item,
    );
  const media = navigator.mediaDevices;
  const failure = (error: unknown): unknown => {
    const { name, message } = error as Error;
    return [name, message, Reflect.get(error as object, "constraint") ?? null];
  };
  const tag = (value: unknown): string => Object.prototype.toString.call(value);
  log.push(tag(media), Object.keys(media.getSupportedConstraints()).length);
  const list = await media.enumerateDevices();
  log.push(list.map((device) => [tag(device), plain(device)]));
  log.push(
    list.map((device) =>
      "getCapabilities" in device
        ? plain((device as InputDeviceInfo).getCapabilities())
        : null,
    ),
  );
  const call = async (constraints?: MediaStreamConstraints): Promise<void> => {
    try {
      const stream = await media.getUserMedia(constraints);
      const tracks = stream.getTracks();
      log.push(
        tracks.map((track) => [
          track.kind,
          track.label,
          plain(track.getSettings()),
          plain(track.getConstraints()),
        ]),
      );
      for (const track of tracks) track.stop();
    } catch (error) {
      log.push(failure(error));
    }
  };
  await call();
  await call({});
  await call({ audio: false, video: false });
  await call({ audio: true, video: true });
  for (const video of [
    { width: 320, height: 240 },
    { width: 1280 },
    { width: { exact: 1280 }, height: { exact: 720 } },
    { frameRate: 10 },
    { frameRate: { exact: 30 } },
    { frameRate: { max: 10 } },
    { aspectRatio: 1 },
    { aspectRatio: { exact: 1.5 } },
    { width: { max: 100 } },
    { resizeMode: "none", width: 320 },
    { facingMode: "user" },
    { facingMode: { exact: "environment" } },
    { width: { min: 4000 } },
    { height: { ideal: 3000 } },
    { advanced: [{ width: 800 }] },
    { width: { min: 641 } },
    { width: { min: 10, max: 5 } },
    { deviceId: { exact: "nope" } },
  ])
    await call({ video });
  for (const audio of [
    { sampleRate: 44_100 },
    { channelCount: 2 },
    { echoCancellation: false },
    { autoGainControl: false, noiseSuppression: false },
    { sampleRate: { exact: 8000 } },
    { deviceId: "default" },
    { latency: 0.5 },
  ])
    await call({ audio });
  const stream = await media.getUserMedia({ audio: true, video: true });
  const [audio, video] = stream.getTracks();
  if (audio == null || video == null) return log;
  log.push(plain(audio.getCapabilities()), plain(video.getCapabilities()));
  for (const constraints of [
    { width: 320, height: 240 },
    { frameRate: 5 },
    { width: { exact: 5000 } },
    {},
  ])
    try {
      await video.applyConstraints(constraints);
      log.push([plain(video.getSettings()), plain(video.getConstraints())]);
    } catch (error) {
      log.push(failure(error));
    }
  const clone = video.clone();
  log.push([clone.label, plain(clone.getSettings())]);
  for (const track of [audio, video, clone]) track.stop();
  const made = new OverconstrainedError("width", "why");
  log.push([
    made.name,
    made.message,
    made.constraint,
    made instanceof DOMException,
  ]);
  return log;
}
