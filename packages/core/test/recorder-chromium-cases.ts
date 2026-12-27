import { Buffer } from "node:buffer";
import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, onTestFailed } from "vitest";
import { installWindow } from "#dom/window";
import { headlessRecorder } from "#headless-recorder";
import { headlessTracks, trackBinding } from "#headless-tracks";
import { ConstructedDOMException, ErrorEvent } from "#web/events";
import { exposeInterfaces } from "#web/idl";
import * as mediastream from "#web/mediastream";
import * as recorder from "#web/parts/recorder";
import {
  attempt,
  controls,
  drawnCamera,
  playBytes,
  playWhole,
  record,
  recordBytes,
  recordTurned,
  sessions,
  slices,
  surface,
  TYPES,
  wait,
} from "./fixtures/recorder/probes.ts";
import { completeReference, referenceBytes } from "./oracle-reference.ts";
import { shardedIt } from "./shard.ts";

function isUnplayed(played: unknown): boolean {
  return typeof played === "string" && played.startsWith("error");
}

const it = shardedIt(3);

installWindow();
Reflect.set(globalThis, "__nativium", {
  tracks: headlessTracks,
  recorder: headlessRecorder,
});
for (const name of ["MediaStream", "MediaStreamTrack"] as const)
  Reflect.set(globalThis, name, mediastream[name]);
for (const name of ["MediaRecorder", "BlobEvent"] as const)
  Reflect.set(globalThis, name, recorder[name]);
Reflect.set(globalThis, "ErrorEvent", ErrorEvent);
Reflect.set(globalThis, "DOMException", ConstructedDOMException);
exposeInterfaces();
const helpers = { attempt, wait, record, TYPES };
for (const [name, value] of Object.entries(helpers))
  Reflect.set(globalThis, name, value);

Reflect.set(
  globalThis,
  "makeStream",
  async (hasAudio: boolean, hasVideo: boolean) => {
    const tracks: Array<mediastream.MediaStreamTrack> = [];
    if (hasAudio)
      tracks.push(
        mediastream.trackFromHost(
          trackBinding.trackFakeCapture(0, 0, 0, 0, 48_000, 1),
        ),
      );
    if (hasVideo)
      tracks.push(
        mediastream.trackFromHost(
          trackBinding.trackFakeCapture(1, 640, 480, 30, 0, 0),
        ),
      );
    return new mediastream.MediaStream(tracks);
  },
);

Reflect.set(globalThis, "makeCamera", () => {
  const id = trackBinding.trackFakeCapture(1, 640, 480, 30, 0, 0);
  return {
    stream: new mediastream.MediaStream([mediastream.trackFromHost(id)]),
    turn: () => trackBinding.trackFakeReconfigure(id, 480, 640, 30),
  };
});

const { args, context: PHONE } = inject("phone");
const server = await chromium.launchServer({
  args: [
    ...args,
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});
const browser = await chromium.connect(server.wsEndpoint());
const context = await browser.newContext(PHONE);
const page = await context.newPage();
await page.route("http://localhost/recorder", async (route) =>
  route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
);
await page.goto("http://localhost/recorder");
await page.evaluate(
  `globalThis.attempt = ${String(attempt)}; globalThis.wait = ${String(wait)}; globalThis.record = ${String(record)}; globalThis.TYPES = ${JSON.stringify(TYPES)};
  globalThis.makeCamera = ${String(drawnCamera)};
  globalThis.makeStream = async (audio, video) => navigator.mediaDevices.getUserMedia({ audio, video });`,
);

afterAll(async () => {
  await server.close();
});

describe("mediaRecorder against Chromium", { timeout: 60_000 }, () => {
  it("answers types, options, and errors as Chromium does", async () => {
    expect(await surface()).toEqual(await page.evaluate(surface));
  });

  it("starts and stops sessions as Chromium does", async () => {
    expect(await sessions()).toEqual(await page.evaluate(sessions));
  });

  it("pauses, flushes, and reacts to track changes as Chromium does", async () => {
    expect(await controls()).toEqual(await page.evaluate(controls));
  });

  it("slices with timecodes as Chromium does", async () => {
    expect(await slices()).toEqual(await page.evaluate(slices));
  });

  const recordings: Array<[string, number | null]> = [
    ["video/webm", null],
    ["video/webm", 200],
    ["video/webm;codecs=vp9,opus", null],
    ["video/webm;codecs=av1,opus", null],
    ["video/x-matroska;codecs=avc1,opus", null],
    ["video/mp4", null],
    ["video/mp4", 200],
    ["video/mp4;codecs=avc1,mp4a.40.2", null],
    ["video/mp4;codecs=av01,opus", 200],
  ];
  for (const [mimeType, timeslice] of recordings)
    it(`records ${mimeType} (slice ${String(timeslice)}) that Chromium plays`, async () => {
      const ours = await recordBytes([mimeType, timeslice]);
      const played = await page.evaluate(playBytes, [ours, mimeType] as const);
      const reference = async (
        attempt: number,
      ): Promise<{ bytes: Array<number>; played: unknown }> => {
        const bytes = referenceBytes(
          await page.evaluate(recordBytes, [mimeType, timeslice] as const),
          attempt,
        );
        return {
          bytes,
          played: await page.evaluate(playBytes, [bytes, mimeType] as const),
        };
      };
      const first = await reference(1);
      const theirs = isUnplayed(played)
        ? first
        : await completeReference(
            first,
            async () => reference(2),
            (result) =>
              isUnplayed(result.played) ? String(result.played) : null,
          );
      onTestFailed(() => {
        for (const [name, bytes] of [
          ["ours", ours],
          ["chromium", theirs.bytes],
        ] as const)
          console.warn(
            `${mimeType} (slice ${String(timeslice)}), ${name}'s ${bytes.length} bytes in base64: ${Buffer.from(bytes).toString("base64")}`,
          );
      });
      expect(played).toEqual(theirs.played);
    });

  for (const mimeType of [
    "video/webm;codecs=vp8",
    "video/webm;codecs=vp9",
    "video/x-matroska;codecs=avc1",
    "video/mp4;codecs=vp9",
    "video/mp4;codecs=av01",
    "video/mp4;codecs=avc3",
  ])
    it(`changes size in the middle of ${mimeType} when the camera turns, as Chromium does`, async () => {
      const ours = await recordTurned(mimeType);
      const theirs = await page.evaluate(recordTurned, mimeType);
      const played = await page.evaluate(playWhole, [ours, mimeType] as const);
      expect(played).toEqual(["ended", ["640x480", "480x640"]]);
      expect(played).toEqual(
        await page.evaluate(playWhole, [theirs, mimeType] as const),
      );
    });

  it("plays to the end when the camera turns during video/mp4;codecs=avc1, which holds one size, where Chromium's own file breaks", async () => {
    const mimeType = "video/mp4;codecs=avc1";
    const ours = await recordTurned(mimeType);
    expect(await page.evaluate(playWhole, [ours, mimeType] as const)).toEqual([
      "ended",
      ["640x480"],
    ]);
  });
});
