import type { Route } from "#probe";

type Recording = { mimeType: string; events: Array<string>; blob: Blob };

async function record(
  stream: MediaStream,
  mimeType: string | undefined,
): Promise<Recording> {
  const recorder = new MediaRecorder(
    stream,
    mimeType == null ? undefined : { mimeType },
  );
  const events: Array<string> = [];
  const parts: Array<Blob> = [];
  for (const type of ["start", "pause", "resume", "error", "stop"])
    recorder.addEventListener(type, () => events.push(type));
  recorder.addEventListener("dataavailable", (event) => {
    parts.push(event.data);
    if (events.at(-1) !== "data") events.push("data");
  });
  const stopped = new Promise((resolve) => {
    recorder.addEventListener("stop", resolve, { once: true });
  });
  recorder.start(250);
  await new Promise((resolve) => setTimeout(resolve, 600));
  recorder.pause();
  recorder.resume();
  await new Promise((resolve) => setTimeout(resolve, 600));
  recorder.stop();
  await stopped;
  return {
    mimeType: recorder.mimeType,
    events,
    blob: new Blob(parts, { type: recorder.mimeType }),
  };
}

async function play(
  root: HTMLElement,
  blob: Blob,
): Promise<[number, number] | string> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  root.append(video);
  const url = URL.createObjectURL(blob);
  video.src = url;
  const outcome = await new Promise<[number, number] | string>((resolve) => {
    const timer = setTimeout(resolve, 8000, "timeout");
    video.addEventListener("loadedmetadata", () => {
      clearTimeout(timer);
      resolve([video.videoWidth, video.videoHeight]);
    });
    video.addEventListener("error", () => {
      clearTimeout(timer);
      resolve(`error ${video.error?.code}`);
    });
  });
  URL.revokeObjectURL(url);
  video.remove();
  return outcome;
}

const route: Route = async (root, probe) => {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 240;
  root.append(canvas);
  const context = canvas.getContext("2d");
  let frame = 0;
  const timer = setInterval(() => {
    if (context == null) return;
    context.fillStyle = `hsl(${(frame * 12) % 360} 80% 50%)`;
    context.fillRect(0, 0, 320, 240);
    context.fillStyle = "white";
    context.fillRect((frame * 8) % 300, 100, 20, 40);
    frame++;
  }, 33);
  const stream = canvas.captureStream(30);
  probe.equal(
    "webm supported",
    MediaRecorder.isTypeSupported("video/webm"),
    true,
  );
  const webm = await record(stream, undefined);
  probe.equal("webm type", webm.mimeType, "video/webm;codecs=vp8");
  probe.equal("webm events", webm.events, [
    "start",
    "data",
    "pause",
    "resume",
    "data",
    "stop",
  ]);
  const header = new Uint8Array(await webm.blob.slice(0, 4).arrayBuffer());
  probe.equal("webm header", [...header], [0x1a, 0x45, 0xdf, 0xa3]);
  probe.ok("webm size", webm.blob.size > 1000, webm.blob.size);
  const mp4 = await record(stream, "video/mp4");
  probe.ok(
    "mp4 type",
    ["video/mp4;codecs=avc1", "video/mp4;codecs=vp9"].includes(mp4.mimeType),
    mp4.mimeType,
  );
  const box = new Uint8Array(await mp4.blob.slice(4, 8).arrayBuffer());
  probe.equal("mp4 header", String.fromCodePoint(...box), "ftyp");
  probe.equal("mp4 playback", await play(root, mp4.blob), [320, 240]);
  if (!/iPhone|iPad/.test(navigator.userAgent))
    probe.equal("webm playback", await play(root, webm.blob), [320, 240]);
  clearInterval(timer);
  for (const track of stream.getTracks()) track.stop();
};

export default route;
