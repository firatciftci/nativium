import { one } from "./lib/dom.ts";

export default function media(root: HTMLElement): void {
  const video = one<HTMLVideoElement>(root, "video");
  const still = one<HTMLCanvasElement>(root, ".still");
  const line = one(root, ".media-status");
  let status = "Not loaded";
  let time = 0;
  let frames = 0;
  const show = (): void => {
    line.textContent = `${status} at ${time.toFixed(1)} s, ${frames} frames`;
  };
  const watch = (): void => {
    video.requestVideoFrameCallback((_now, metadata) => {
      frames = metadata.presentedFrames;
      show();
      watch();
    });
  };
  const on = (type: string, next: () => void): void => {
    video.addEventListener(type, () => {
      next();
      show();
    });
  };
  on("loadedmetadata", () => {
    status = `Ready, ${video.duration.toFixed(1)} s`;
    watch();
  });
  on("play", () => (status = "Playing"));
  on("pause", () => (status = "Paused"));
  on("ended", () => (status = "Ended"));
  on("timeupdate", () => (time = video.currentTime));
  const click = (selector: string, run: () => unknown): void =>
    one(root, selector).addEventListener("click", () => void run());
  click(".media-play", async () => video.play());
  click(".media-pause", () => video.pause());
  click(".media-seek", () => (video.currentTime = 2));
  click(".media-full", async () => video.requestFullscreen());
  click(".media-grab", () =>
    still.getContext("2d")?.drawImage(video, 0, 0, still.width, still.height),
  );
}
