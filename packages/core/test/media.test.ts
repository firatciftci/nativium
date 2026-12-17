import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { installWindow } from "#dom/window";
import { LINKED_FAMILIES } from "#native/linked";
import { grantActivation } from "#web/events";
import { launch } from "@nativium/core/headless";
import Media from "./fixtures/Media.ts";

installWindow();

const BASE = pathToFileURL(
  `${path.resolve(import.meta.dirname, "../../../apps/lab/public/media")}/`,
).href;
const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

async function event(target: EventTarget, type: string): Promise<void> {
  return new Promise((resolve) => {
    target.addEventListener(type, () => resolve(), { once: true });
  });
}

function video(src: string | null = `${BASE}clip.webm`): HTMLVideoElement {
  session.app = launch(Media);
  const found: unknown = document.querySelector("#clip");
  if (!(found instanceof HTMLVideoElement)) throw new TypeError("no video");
  if (src != null) found.src = src;
  return found;
}

describe("hTMLMediaElement", () => {
  it("reflects attributes from the template", () => {
    const clip = video(null);
    expect([
      clip.muted,
      clip.autoplay,
      clip.controls,
      clip.playsInline,
    ]).toEqual([true, true, true, true]);
    clip.toggleAttribute("muted", true);
    expect(clip.defaultMuted).toBe(true);
    expect(clip.poster).toMatch(/poster\.jpg$/);
    expect(clip.preload).toBe("metadata");
    expect([clip.networkState, clip.readyState, clip.paused]).toEqual([
      clip.NETWORK_EMPTY,
      clip.HAVE_NOTHING,
      true,
    ]);
    expect(clip.duration).toBeNaN();
  });

  it("answers canPlayType like the platform", () => {
    const clip = video();
    expect(clip.canPlayType("video/mp4")).toBe("maybe");
    expect(clip.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')).toBe(
      "probably",
    );
    expect(clip.canPlayType('video/mp4; codecs="bogus"')).toBe("");
    expect(clip.canPlayType("video/webm")).toBe("maybe");
    expect(clip.canPlayType("video/x-unknown")).toBe("");
  });

  it("loads metadata, autoplays muted, and reports ranges", async () => {
    const clip = video();
    await event(clip, "playing");
    expect([clip.videoWidth, clip.videoHeight]).toEqual([320, 180]);
    expect(clip.duration).toBeCloseTo(4, 1);
    expect(clip.paused).toBe(false);
    expect(clip.buffered.length).toBe(1);
    expect(clip.seekable.end(0)).toBeCloseTo(4, 1);
    expect(() => clip.buffered.start(1)).toThrow(
      /IndexSizeError|maximum bound/,
    );
    await event(clip, "ended");
    expect([clip.ended, clip.paused, clip.currentTime]).toEqual([
      true,
      true,
      clip.duration,
    ]);
  });

  it("validates volume and time and fires change events", async () => {
    const clip = video();
    expect(() => {
      clip.volume = 2;
    }).toThrow(/outside the range/);
    expect(() => {
      clip.currentTime = NaN;
    }).toThrow(TypeError);
    const changed = event(clip, "volumechange");
    clip.volume = 0.25;
    await changed;
    const rate = event(clip, "ratechange");
    clip.playbackRate = 2;
    await rate;
    expect([clip.volume, clip.playbackRate]).toEqual([0.25, 2]);
  });

  it("rejects unmuted play without a user activation", async () => {
    const clip = video();
    clip.muted = false;
    await expect(clip.play()).rejects.toMatchObject({
      name: "NotAllowedError",
    });
  });

  it("calls video frame callbacks and enters fullscreen", async () => {
    const clip = video();
    await event(clip, "playing");
    const frame = await new Promise<VideoFrameCallbackMetadata>((resolve) => {
      clip.requestVideoFrameCallback((_now, metadata) => resolve(metadata));
    });
    expect([frame.width, frame.height]).toEqual([320, 180]);
    expect(frame.presentedFrames).toBe(1);
    const entered = event(document, "fullscreenchange");
    grantActivation();
    await clip.requestFullscreen();
    await entered;
    expect(document.fullscreenElement).toBe(clip);
    const left = event(document, "fullscreenchange");
    await document.exitFullscreen();
    await left;
    expect(document.fullscreenElement).toBeNull();
  });

  it("reports a release build that didn't link media once and leaves the element empty", async () => {
    const errors: Array<unknown> = [];
    const listener = (event: ErrorEvent): void => {
      errors.push(event.error);
      event.preventDefault();
    };
    addEventListener("error", listener);
    Reflect.set(globalThis, LINKED_FAMILIES, []);
    try {
      const clip = video();
      clip.currentTime = 1;
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(clip.videoWidth).toBe(0);
      expect(errors).toHaveLength(1);
      expect(String(errors[0])).toMatch(
        /NotSupportedError.*add "media" to capabilities\.include/,
      );
    } finally {
      Reflect.deleteProperty(globalThis, LINKED_FAMILIES);
      removeEventListener("error", listener);
    }
  });

  it("draws nothing from a video without a decoded frame", () => {
    const clip = video();
    const canvas = document.querySelector("#frame");
    if (!(canvas instanceof HTMLCanvasElement))
      throw new TypeError("no canvas");
    const ctx = canvas.getContext("2d");
    expect(() => ctx?.drawImage(clip, 0, 0)).not.toThrow();
  });

  it("plays detached audio from the Audio constructor", async () => {
    const audio = new Audio(`${BASE}tone.mp3`);
    expect(audio instanceof HTMLAudioElement).toBe(true);
    session.app = launch(Media);
    audio.muted = true;
    await audio.play();
    expect(audio.paused).toBe(false);
    audio.pause();
    expect(audio.paused).toBe(true);
    expect(MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED).toBe(4);
  });

  it("loads a WAV from a blob URL", async () => {
    const frames = 4000;
    const bytes = new DataView(new ArrayBuffer(44 + frames * 2));
    for (const [offset, text] of [
      [0, "RIFF"],
      [8, "WAVE"],
      [12, "fmt "],
      [36, "data"],
    ] as const)
      for (const [index, character] of [...text].entries())
        bytes.setUint8(offset + index, character.codePointAt(0) ?? 0);
    bytes.setUint32(4, 36 + frames * 2, true);
    bytes.setUint32(16, 16, true);
    bytes.setUint16(20, 1, true);
    bytes.setUint16(22, 1, true);
    bytes.setUint32(24, 8000, true);
    bytes.setUint32(28, 16_000, true);
    bytes.setUint16(32, 2, true);
    bytes.setUint16(34, 16, true);
    bytes.setUint32(40, frames * 2, true);
    session.app = launch(Media);
    const audio = new Audio(
      URL.createObjectURL(new Blob([bytes.buffer], { type: "audio/wav" })),
    );
    await event(audio, "loadedmetadata");
    expect(audio.error).toBeNull();
    expect(audio.duration).toBe(0.5);
  });

  it("defers loading with preload none like Chromium", async () => {
    session.app = launch(Media);
    const clip = document.createElement("video");
    const log: Array<[string, number, number]> = [];
    for (const type of ["loadstart", "suspend", "loadedmetadata"])
      clip.addEventListener(type, () => {
        log.push([type, clip.networkState, clip.readyState]);
      });
    clip.preload = "none";
    clip.src = `${BASE}clip.webm`;
    document.body.append(clip);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(log).toEqual([
      ["loadstart", 1, 0],
      ["suspend", 1, 0],
    ]);
    expect(clip.currentSrc).toBe(`${BASE}clip.webm`);
    clip.currentTime = 0.5;
    expect([clip.currentTime, clip.readyState]).toEqual([0.5, 0]);
    const loaded = event(clip, "loadedmetadata");
    clip.preload = "metadata";
    await loaded;
    expect(clip.readyState).toBeGreaterThan(0);
  });

  it("loads a preload none source on play() and load()", async () => {
    session.app = launch(Media);
    const played = document.createElement("video");
    played.preload = "none";
    played.muted = true;
    played.src = `${BASE}clip.webm`;
    document.body.append(played);
    await event(played, "suspend");
    const metadata = event(played, "loadedmetadata");
    await played.play();
    await metadata;
    const loaded = document.createElement("video");
    loaded.preload = "none";
    loaded.src = `${BASE}clip.webm`;
    document.body.append(loaded);
    await event(loaded, "suspend");
    const reloaded = event(loaded, "loadedmetadata");
    loaded.load();
    await reloaded;
    expect([played.readyState > 0, loaded.readyState > 0]).toEqual([
      true,
      true,
    ]);
  });
});
