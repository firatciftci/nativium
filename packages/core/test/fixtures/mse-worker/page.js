async (workerSource, fixtures) => {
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
  attempt("can construct", () => MediaSource.canConstructInDedicatedWorker);
  attempt("handle type", () => typeof MediaSourceHandle);
  attempt("handle constructor", () => new MediaSourceHandle());
  attempt("handle in window", () => "handle" in MediaSource.prototype);
  attempt("handle members", () =>
    Object.getOwnPropertyNames(MediaSourceHandle.prototype),
  );
  attempt("source object", () => {
    document.createElement("video").srcObject = new MediaSource();
  });
  const video = document.createElement("video");
  video.muted = true;
  document.body.append(video);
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
      log.push([`video ${type}`, video.readyState, video.networkState]);
    });
  const worker = new Worker(
    URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" })),
  );
  const waitFor = (key) =>
    new Promise((resolve) => {
      const listener = (event) => {
        if (event.data?.[key] == null) return;
        worker.removeEventListener("message", listener);
        resolve(event.data[key]);
      };
      worker.addEventListener("message", listener);
      setTimeout(resolve, 5000, null);
    });
  const handle = await waitFor("handle");
  log.push([
    "received",
    Object.prototype.toString.call(handle),
    handle instanceof MediaSourceHandle,
  ]);
  video.srcObject = handle;
  log.push([
    "assigned",
    video.srcObject === handle,
    video.currentSrc,
    video.networkState,
    video.readyState,
  ]);
  const playable = new Promise((resolve) => {
    video.addEventListener("canplaythrough", resolve, { once: true });
    setTimeout(resolve, 5000);
  });
  const appended = waitFor("appended");
  worker.postMessage({ fixtures });
  await appended;
  await playable;
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  log.push([
    "buffered",
    round(video.duration),
    ranges(video.buffered),
    ranges(video.seekable),
    video.readyState,
    video.videoWidth,
    video.videoHeight,
  ]);
  const ended = waitFor("ended");
  worker.postMessage({ end: true });
  await ended;
  await new Promise((resolve) => {
    setTimeout(resolve, 200);
  });
  log.push(["ended", round(video.duration), ranges(video.buffered)]);
  video.srcObject = null;
  await new Promise((resolve) => {
    setTimeout(resolve, 200);
  });
  log.push([
    "cleared",
    video.srcObject,
    video.networkState,
    video.readyState,
    ranges(video.buffered),
  ]);
  const finished = waitFor("log");
  worker.postMessage({ finish: true });
  const workerLog = await finished;
  worker.terminate();
  video.remove();
  return JSON.stringify({ window: log, worker: workerLog });
};
