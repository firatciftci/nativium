import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { canvasRun } from "#headless-canvas";
import { subtle } from "#headless-subtle";
import { headlessTracks, trackBinding } from "#headless-tracks";
import { connectCanvas } from "#web/canvas-commands";
import { ConstructedDOMException } from "#web/events";
import * as mediastream from "#web/mediastream";
import * as capture from "#web/parts/capture";
import { backends } from "#web/subtle-backend";
import {
  capture as canvasCapture,
  devices,
  playback,
  streams,
} from "./fixtures/mediastream-probes.ts";

installWindow();
backends.current = subtle;
Reflect.set(globalThis, "__nativium", { tracks: headlessTracks });
connectCanvas(canvasRun);
for (const name of [
  "CanvasCaptureMediaStreamTrack",
  "MediaStream",
  "MediaStreamTrack",
  "MediaStreamTrackEvent",
] as const)
  Reflect.set(globalThis, name, mediastream[name]);
Reflect.set(globalThis, "OverconstrainedError", capture.OverconstrainedError);
Reflect.set(globalThis, "DOMException", ConstructedDOMException);

const VIDEO = 1;

function source(): { source: number; track: MediaStreamTrack } {
  const id = trackBinding.trackSource(VIDEO, 640, 480);
  return {
    source: id,
    track: mediastream.trackFromHost(
      trackBinding.trackCreate(id),
    ) as unknown as MediaStreamTrack,
  };
}

Reflect.set(globalThis, "makeTrack", async () => source().track);

const { args, context: PHONE } = inject("phone");
const server = await chromium.launchServer({
  args: [
    ...args,
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
  ],
});
const browser = await chromium.connect(server.wsEndpoint());
const context = await browser.newContext(PHONE);
const page = await context.newPage();
await page.route("http://localhost/streams", async (route) =>
  route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
);
await page.goto("http://localhost/streams");
await page.evaluate(() => {
  Reflect.set(globalThis, "makeTrack", async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    return stream.getVideoTracks()[0];
  });
});

afterAll(async () => {
  await server.close();
});

const chromiumDevices = await page.evaluate(devices);

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 50));
}

async function framedSource(): Promise<MediaStreamTrack> {
  const { source: id, track } = source();
  trackBinding.trackSourceMuted(id, true);
  await settle();
  const timer = setInterval(() => {
    trackBinding.trackSourceMuted(id, false);
    trackBinding.trackSourcePush(id, 640, 480);
  }, 30);
  track.addEventListener("ended", () => clearInterval(timer));
  return track;
}

describe("mediaStream against Chromium", () => {
  it("lists and opens fake devices as Chromium does", async () => {
    expect(await devices()).toEqual(chromiumDevices);
  });

  it("captures a canvas as Chromium does", async () => {
    expect(await canvasCapture()).toEqual(await page.evaluate(canvasCapture));
  });

  it("plays a stream in a video element as Chromium does", async () => {
    const expected = await page.evaluate(playback);
    Reflect.set(globalThis, "makeTrack", framedSource);
    try {
      expect(await playback()).toEqual(expected);
    } finally {
      Reflect.set(globalThis, "makeTrack", async () => source().track);
    }
  });

  it("manages tracks and streams as Chromium does", async () => {
    expect(await streams()).toEqual(await page.evaluate(streams));
  });

  it("fires ended, mute, and unmute from the source", async () => {
    const { source: id, track } = source();
    const events: Array<string> = [];
    for (const type of ["ended", "mute", "unmute"])
      track.addEventListener(type, () =>
        events.push(`${type} ${track.readyState} ${track.muted}`),
      );
    const stream = new MediaStream([track]);
    stream.addEventListener("inactive", () => events.push("inactive"));
    trackBinding.trackSourceMuted(id, true);
    await settle();
    trackBinding.trackSourceMuted(id, false);
    await settle();
    trackBinding.trackSourceEnd(id);
    await settle();
    expect(events).toEqual([
      "mute live true",
      "unmute live false",
      "ended ended false",
      "inactive",
    ]);
  });

  it("sends black frames while disabled and stops the source with its last track", async () => {
    const { source: id, track } = source();
    const key = trackBinding.trackCountFrames(
      mediastream.hostTrack(track as unknown as mediastream.MediaStreamTrack),
    );
    trackBinding.trackSourcePush(id, 640, 480);
    track.enabled = false;
    trackBinding.trackSourcePush(id, 640, 480);
    expect(trackBinding.trackFrames(key)).toEqual([2, 1]);
    expect(track.getSettings()).toEqual({
      width: 640,
      height: 480,
      aspectRatio: 640 / 480,
      frameRate: 30,
    });
    const clone = track.clone();
    track.stop();
    expect(trackBinding.trackStoppedSources()).not.toContain(id);
    clone.stop();
    expect(trackBinding.trackStoppedSources()).toContain(id);
  });
});
