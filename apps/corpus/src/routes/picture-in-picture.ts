import type { Route } from "#probe";

async function attach(video: HTMLVideoElement): Promise<void> {
  const names = [
    "init-0.mp4",
    "chunk-0-1.m4s",
    "chunk-0-2.m4s",
    "chunk-0-3.m4s",
  ];
  const parts = await Promise.all(
    names.map(async (name) => {
      const response = await fetch(`/fixtures/dash/${name}`);
      return response.arrayBuffer();
    }),
  );
  const source = new MediaSource();
  video.src = URL.createObjectURL(source);
  await new Promise((resolve) => {
    source.addEventListener("sourceopen", resolve, { once: true });
  });
  const buffer = source.addSourceBuffer('video/mp4; codecs="avc1.42c01e"');
  for (const part of parts) {
    const done = new Promise((resolve) => {
      buffer.addEventListener("updateend", resolve, { once: true });
    });
    buffer.appendBuffer(part);
    await done;
  }
  source.endOfStream();
}

const route: Route = async (root, probe) => {
  const isEnabled = document.pictureInPictureEnabled;
  if (/iPhone|iPad/.test(navigator.userAgent))
    probe.observe("enabled", isEnabled);
  else probe.equal("enabled", isEnabled, true);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.style.width = "320px";
  video.style.height = "180px";
  root.append(video);
  await attach(video);
  await probe.waitFor("metadata", () => video.readyState >= 1, 8000);
  await video.play();
  await probe.waitFor("playing", () => video.currentTime > 1, 8000);
  const quality = video.getVideoPlaybackQuality();
  probe.ok(
    "frames decoded",
    quality.totalVideoFrames > 0,
    quality.totalVideoFrames,
  );
  probe.ok(
    "dropped within total",
    quality.droppedVideoFrames <= quality.totalVideoFrames,
    [quality.droppedVideoFrames, quality.totalVideoFrames],
  );
  probe.equal("corrupted", quality.corruptedVideoFrames, 0);
  probe.equal(
    "webkitDecodedFrameCount",
    Number(Reflect.get(video, "webkitDecodedFrameCount")) >=
      quality.totalVideoFrames,
    true,
  );
  const events: Array<string> = [];
  video.addEventListener("enterpictureinpicture", () => events.push("enter"));
  video.addEventListener("leavepictureinpicture", () => events.push("leave"));
  const outcome: { window: PictureInPictureWindow | null; error: string } = {
    window: null,
    error: "",
  };
  const button = document.createElement("button");
  button.id = "picture-in-picture";
  button.textContent = "Picture in picture";
  const request = async (): Promise<void> => {
    try {
      outcome.window = await video.requestPictureInPicture();
    } catch (error) {
      outcome.error = String(error);
    }
  };
  button.addEventListener("click", () => {
    void request();
  });
  root.append(button);
  return {
    selector: "#picture-in-picture",
    text: "",
    verify: async (after) => {
      await after.waitFor(
        "entered",
        () => outcome.window != null || outcome.error !== "",
        8000,
      );
      if (!isEnabled) {
        after.equal(
          "request error",
          outcome.error,
          "NotSupportedError: Failed to execute 'requestPictureInPicture' on 'HTMLVideoElement': Picture-in-Picture is not available.",
        );
        video.pause();
        return;
      }
      after.equal("request error", outcome.error, "");
      const { window } = outcome;
      if (window == null) return;
      after.ok("window size", window.width > 0 && window.height > 0, [
        window.width,
        window.height,
      ]);
      after.equal("element", document.pictureInPictureElement === video, true);
      after.equal("enter event", events, ["enter"]);
      await document.exitPictureInPicture();
      await after.waitFor("left", () => events.includes("leave"), 8000);
      after.equal(
        "after exit",
        [document.pictureInPictureElement, window.width],
        [null, 0],
      );
      video.pause();
    },
  };
};

export default route;
