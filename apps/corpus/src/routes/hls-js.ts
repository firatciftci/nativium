import Hls from "hls.js";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  probe.equal("isSupported", Hls.isSupported(), true);
  if (!Hls.isSupported()) return;
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.style.width = "320px";
  video.style.height = "180px";
  root.append(video);
  const hls = new Hls({ startLevel: 0, capLevelToPlayerSize: false });
  const errors: Array<string> = [];
  hls.on(Hls.Events.ERROR, (_, data) => {
    if (data.fatal) errors.push(`${data.type} ${data.details}`);
  });
  const parsed = new Promise<number>((resolve) => {
    hls.on(Hls.Events.MANIFEST_PARSED, (_, data) =>
      resolve(data.levels.length),
    );
  });
  const levelLoaded = new Promise<number>((resolve) => {
    hls.on(Hls.Events.LEVEL_LOADED, (_, data) =>
      resolve(data.details.fragments.length),
    );
  });
  const levels: Array<number> = [];
  const switches: Array<number> = [];
  hls.on(Hls.Events.FRAG_BUFFERED, (_, data) => {
    levels.push(data.frag.level);
  });
  hls.on(Hls.Events.LEVEL_SWITCHED, (_, data) => {
    switches.push(data.level);
  });
  const attached = new Promise<void>((resolve) => {
    hls.on(Hls.Events.MEDIA_ATTACHED, () => {
      resolve();
    });
  });
  hls.attachMedia(video);
  await attached;
  probe.ok("media source url", video.src.startsWith("blob:"), video.src);
  hls.loadSource("/fixtures/hls/master.m3u8");
  probe.equal("levels", await parsed, 2);
  probe.equal("fragments", await levelLoaded, 3);
  probe.equal(
    "level heights",
    hls.levels.map((level) => level.height),
    [360, 720],
  );
  await probe.waitFor("fragment buffered", () => levels.length > 0, 8000);
  probe.ok("buffered", video.buffered.length > 0, video.buffered.length);
  await probe.waitFor("metadata", () => video.readyState >= 1, 5000);
  probe.equal("low size", [video.videoWidth, video.videoHeight], [640, 360]);
  await video.play();
  await probe.waitFor("playing", () => video.currentTime > 0.5, 8000);
  hls.nextLevel = 1;
  await probe.waitFor("switched", () => switches.includes(1), 8000);
  await probe.waitFor("high buffered", () => levels.includes(1), 8000);
  await probe.waitFor("high size", () => video.videoHeight === 720, 8000);
  probe.equal("high width", video.videoWidth, 1280);
  await probe.waitFor("ended", () => video.ended, 8000);
  probe.equal("errors", errors, []);
  probe.equal("media error", video.error, null);
  hls.destroy();
};

export default route;
