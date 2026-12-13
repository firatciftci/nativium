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
  await new Promise((resolve) => setTimeout(resolve, 300));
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
