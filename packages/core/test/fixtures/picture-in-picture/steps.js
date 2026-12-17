var log = [];
var first;
var second;
var opened;
var labelOf = (element) => (element === first ? "first" : "second");
var tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var attempt = async (label, run) => {
  try {
    const value = await run();
    log.push([label, "ok", Object.prototype.toString.call(value)]);
    return value;
  } catch (error) {
    log.push([label, error.name, error.message]);
    return null;
  }
};
var make = async (src) => {
  const element = document.createElement("video");
  element.muted = true;
  element.addEventListener("enterpictureinpicture", (event) =>
    log.push([
      labelOf(element),
      event.type,
      event.bubbles,
      event.cancelable,
      event.isTrusted,
      event.constructor.name,
      event.pictureInPictureWindow.width > 0,
      event.pictureInPictureWindow.height > 0,
      document.pictureInPictureElement === element,
    ]),
  );
  element.addEventListener("leavepictureinpicture", (event) =>
    log.push([
      labelOf(element),
      event.type,
      event.bubbles,
      event.pictureInPictureWindow.width,
      event.pictureInPictureWindow.height,
      document.pictureInPictureElement,
    ]),
  );
  document.body.append(element);
  if (src != null) {
    element.src = src;
    await new Promise((resolve) =>
      element.addEventListener("loadedmetadata", resolve, { once: true }),
    );
  }
  return element;
};
var steps = [
  async () => {
    log.push([
      "enabled",
      document.pictureInPictureEnabled,
      document.pictureInPictureElement,
    ]);
    const empty = await make(null);
    await attempt("no metadata", () => empty.requestPictureInPicture());
    empty.remove();
    first = await make(SRC);
    second = await make(SRC);
    await attempt("exit without element", () =>
      document.exitPictureInPicture(),
    );
    first.disablePictureInPicture = true;
    await attempt("disabled", () => first.requestPictureInPicture());
    first.disablePictureInPicture = false;
    const quality = first.getVideoPlaybackQuality();
    log.push([
      "quality",
      Object.prototype.toString.call(quality),
      quality.totalVideoFrames,
      quality.droppedVideoFrames,
      quality.corruptedVideoFrames,
      quality.creationTime > 0,
      quality === first.getVideoPlaybackQuality(),
    ]);
    log.push([
      "controlsList",
      String(first.controlsList),
      first.controlsList.supports("nofullscreen"),
      first.controlsList.supports("nothing"),
    ]);
    first.setAttribute("controlslist", "nodownload nothing");
    log.push([
      "controlsList",
      first.controlsList.length,
      first.controlsList.contains("nodownload"),
    ]);
    document.addEventListener("enterpictureinpicture", () =>
      log.push(["document", "enter"]),
    );
    document.addEventListener("leavepictureinpicture", () =>
      log.push(["document", "leave"]),
    );
  },
  async () => {
    const request = first.requestPictureInPicture();
    log.push(["requested", document.pictureInPictureElement]);
    opened = await request;
    log.push([
      "opened",
      Object.prototype.toString.call(opened),
      opened.width > 0,
      Math.round((opened.width / opened.height) * 10),
      document.pictureInPictureElement === first,
    ]);
    const replaced = await second.requestPictureInPicture();
    log.push([
      "replaced",
      replaced === opened,
      opened.width,
      opened.height,
      replaced.width > 0,
      document.pictureInPictureElement === second,
    ]);
    log.push(["same", (await second.requestPictureInPicture()) === replaced]);
    const exited = document.exitPictureInPicture();
    log.push(["exiting", document.pictureInPictureElement === second]);
    log.push([
      "exited",
      await exited,
      replaced.width,
      document.pictureInPictureElement,
    ]);
    await attempt("no gesture", () => first.requestPictureInPicture());
  },
  async () => {
    await first.requestPictureInPicture();
    first.disablePictureInPicture = true;
    await tick(200);
    log.push(["after disable", document.pictureInPictureElement]);
    first.disablePictureInPicture = false;
  },
  async () => {
    await second.requestPictureInPicture();
    second.remove();
    await tick(200);
    log.push(["after remove", document.pictureInPictureElement === second]);
    await second.requestPictureInPicture();
    first.remove();
    second.remove();
    log.push([
      "event",
      new PictureInPictureEvent("x", { pictureInPictureWindow: opened })
        .bubbles,
    ]);
    await attempt("event init", async () => new PictureInPictureEvent("x", {}));
    await attempt("window", async () => new PictureInPictureWindow());
    await attempt("quality", async () => new VideoPlaybackQuality());
    log.push([
      "audio",
      typeof document.createElement("audio").requestPictureInPicture,
    ]);
  },
];
