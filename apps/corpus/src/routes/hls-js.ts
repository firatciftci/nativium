import Hls from "hls.js";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  probe.equal("isSupported", Hls.isSupported(), true);
  if (!Hls.isSupported()) return;
  const video = document.createElement("video");
  video.muted = true;
  root.append(video);
  const hls = new Hls({ autoStartLoad: true });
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
  const attached = new Promise<void>((resolve) => {
    hls.on(Hls.Events.MEDIA_ATTACHED, () => resolve());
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
  hls.destroy();
};

export default route;
