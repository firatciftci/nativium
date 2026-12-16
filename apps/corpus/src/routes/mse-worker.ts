import type { Route } from "#probe";

const WORKER = `
const source = new MediaSource();
const handle = source.handle;
postMessage({ handle }, [handle]);
const append = async (buffer, parts) => {
  for (const part of parts) {
    const done = new Promise((resolve) => {
      buffer.addEventListener("updateend", resolve, { once: true });
    });
    buffer.appendBuffer(part);
    await done;
  }
};
onmessage = async (event) => {
  if (source.readyState !== "open")
    await new Promise((resolve) => {
      source.addEventListener("sourceopen", resolve, { once: true });
    });
  const video = source.addSourceBuffer('video/mp4; codecs="avc1.42c01e"');
  const audio = source.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"');
  await append(video, event.data.video);
  await append(audio, event.data.audio);
  source.endOfStream();
  postMessage({ ended: source.readyState });
};
`;

async function load(names: Array<string>): Promise<Array<ArrayBuffer>> {
  return Promise.all(
    names.map(async (name) => {
      const response = await fetch(`/fixtures/dash/${name}`);
      return response.arrayBuffer();
    }),
  );
}

const route: Route = async (root, probe) => {
  probe.equal(
    "canConstructInDedicatedWorker",
    MediaSource.canConstructInDedicatedWorker,
    true,
  );
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.style.width = "320px";
  video.style.height = "180px";
  root.append(video);
  const worker = new Worker(
    URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" })),
  );
  const messages: Array<Record<string, unknown>> = [];
  worker.addEventListener("message", (event: MessageEvent) => {
    messages.push(event.data as Record<string, unknown>);
  });
  await probe.waitFor("handle", () => messages.length > 0, 5000);
  const handle = messages[0]?.handle;
  probe.ok("handle", handle instanceof MediaSourceHandle, String(handle));
  Reflect.set(video, "srcObject", handle);
  probe.ok("srcObject", video.srcObject === handle);
  const parts = ["1", "2", "3"];
  const fixtures = {
    video: await load(["init-0.mp4", ...parts.map((n) => `chunk-0-${n}.m4s`)]),
    audio: await load(["init-2.mp4", ...parts.map((n) => `chunk-2-${n}.m4s`)]),
  };
  worker.postMessage(fixtures, [...fixtures.video, ...fixtures.audio]);
  await probe.waitFor("appended", () => messages.length > 1, 8000);
  probe.equal("ready state", messages[1]?.ended, "ended");
  await probe.waitFor("metadata", () => video.readyState >= 1, 5000);
  probe.equal("size", [video.videoWidth, video.videoHeight], [640, 360]);
  await probe.waitFor("duration", () => Number.isFinite(video.duration), 5000);
  probe.equal("duration", Math.round(video.duration * 10) / 10, 6);
  await video.play();
  await probe.waitFor("playing", () => video.currentTime > 0.5, 8000);
  await probe.waitFor("ended", () => video.ended, 10_000);
  probe.equal("media error", video.error, null);
  video.srcObject = null;
  worker.terminate();
};

export default route;
