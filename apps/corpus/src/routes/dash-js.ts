import { MediaPlayer, supportsMediaSource } from "dashjs";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  probe.equal("supportsMediaSource", supportsMediaSource(), true);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.style.width = "320px";
  video.style.height = "180px";
  root.append(video);
  const player = MediaPlayer().create();
  player.updateSettings({
    debug: { logLevel: 0 },
    streaming: {
      buffer: { bufferTimeDefault: 1, bufferTimeAtTopQuality: 1 },
      abr: {
        autoSwitchBitrate: { audio: false, video: false },
        initialBitrate: { audio: -1, video: 1 },
      },
    },
  });
  const errors: Array<string> = [];
  player.on("error", (event) => {
    errors.push(JSON.stringify(event.error));
  });
  const buffered: Array<string> = [];
  player.on("fragmentLoadingCompleted", (event) => {
    const request = event.request as typeof event.request & {
      representation: { id: string } | null;
    };
    if (request.type === "MediaSegment")
      buffered.push(`${request.mediaType} ${request.representation?.id}`);
  });
  const rendered: Array<string> = [];
  player.on("qualityChangeRendered", (event) => {
    rendered.push(`${event.mediaType} ${event.newRepresentation.id}`);
  });
  const ended = { value: false };
  player.on("playbackEnded", () => {
    ended.value = true;
  });
  const initialized = new Promise<void>((resolve) => {
    player.on("streamInitialized", () => {
      resolve();
    });
  });
  player.initialize(video, "/fixtures/dash/manifest.mpd", false);
  await initialized;
  probe.ok("media source url", video.src.startsWith("blob:"), video.src);
  const representations = player.getRepresentationsByType("video");
  probe.equal(
    "representation heights",
    representations.map((each) => each.height),
    [360, 720],
  );
  probe.equal(
    "representation codecs",
    representations.map((each) => each.codecs),
    ["avc1.42c01e", "avc1.4d401f"],
  );
  await probe.waitFor(
    "video segment buffered",
    () => buffered.includes("video 0"),
    8000,
  );
  await probe.waitFor(
    "audio segment buffered",
    () => buffered.includes("audio 2"),
    8000,
  );
  await probe.waitFor("metadata", () => video.readyState >= 1, 5000);
  probe.equal("low size", [video.videoWidth, video.videoHeight], [640, 360]);
  probe.equal("duration", Math.round(video.duration * 10) / 10, 6);
  await video.play();
  await probe.waitFor("playing", () => video.currentTime > 0.5, 8000);
  player.setRepresentationForTypeByIndex("video", 1);
  await probe.waitFor(
    "high buffered",
    () => buffered.includes("video 1"),
    8000,
  );
  await probe.waitFor("high size", () => video.videoHeight === 720, 8000);
  probe.equal("high width", video.videoWidth, 1280);
  await probe.waitFor(
    "high rendered",
    () => rendered.includes("video 1"),
    8000,
  );
  await probe.waitFor("ended", () => ended.value, 10_000);
  probe.equal("errors", errors, []);
  probe.equal("media error", video.error, null);
  player.destroy();
};

export default route;
