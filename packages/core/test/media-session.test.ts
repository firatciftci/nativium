import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { afterAll, afterEach, expect, inject, it, vi } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import Media from "./fixtures/Media.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");
const BASE = pathToFileURL(
  `${path.resolve(import.meta.dirname, "../../../apps/lab/public/media")}/`,
).href;
const browser = await chromium.connect(inject("chromium"));
const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

afterAll(async () => {
  await browser.close();
});

type ChapterLike = { title: string; startTime: number; artwork: unknown };

function surface(): Array<unknown> {
  const out: Array<unknown> = [];
  const attempt = (run: () => unknown): void => {
    try {
      const result = run();
      out.push(result === undefined ? "ok" : JSON.stringify(result));
    } catch (error) {
      out.push(
        error instanceof Error ? `${error.name}: ${error.message}` : "thrown",
      );
    }
  };
  const media = navigator.mediaSession;
  const call = (name: string, args: Array<unknown>): unknown =>
    Reflect.apply(
      Reflect.get(media, name) as (...args: Array<unknown>) => unknown,
      media,
      args,
    );
  const Chapters = Reflect.get(
    globalThis,
    "ChapterInformation",
  ) as new () => object;
  attempt(() => [
    String(media),
    media.metadata,
    media.playbackState,
    Object.getOwnPropertyNames(MediaSession.prototype).toSorted((a, b) =>
      a.localeCompare(b),
    ),
    Object.getOwnPropertyNames(MediaMetadata.prototype).toSorted((a, b) =>
      a.localeCompare(b),
    ),
    Object.getOwnPropertyNames(Chapters.prototype).toSorted((a, b) =>
      a.localeCompare(b),
    ),
    [
      MediaMetadata.length,
      ...[
        "setActionHandler",
        "setMicrophoneActive",
        "setCameraActive",
        "setPositionState",
      ].map((name): unknown =>
        Reflect.get(Reflect.get(media, name) as object, "length"),
      ),
    ],
    media === navigator.mediaSession,
  ]);
  attempt(() => new MediaSession());
  attempt(() => Reflect.construct(Chapters, []));
  attempt(() => {
    Reflect.set(media, "playbackState", "bogus");
    const kept = media.playbackState;
    media.playbackState = "paused";
    return [kept, media.playbackState];
  });
  for (const action of [
    "play",
    "seekto",
    "skipad",
    "hangup",
    "enterpictureinpicture",
    "voiceactivity",
    "bogus",
  ])
    attempt(() => {
      media.setActionHandler(action as MediaSessionAction, () => {});
    });
  attempt(() => {
    call("setActionHandler", ["play"]);
  });
  attempt(() => {
    call("setActionHandler", ["play", 5]);
  });
  attempt(() => {
    media.setActionHandler("play", null);
  });
  for (const state of [
    undefined,
    {},
    { duration: 10 },
    { duration: 10, position: 3, playbackRate: 2 },
    { duration: -1 },
    { duration: 10, position: 11 },
    { duration: 10, playbackRate: 0 },
    { duration: Infinity, position: 5 },
    { duration: NaN },
    { position: 3 },
    { duration: 10, position: -1 },
    { duration: 10, playbackRate: NaN },
    { duration: 10, position: NaN },
    5,
  ])
    attempt(() => {
      call("setPositionState", [state]);
    });
  attempt(() => {
    Reflect.set(media, "metadata", {});
  });
  attempt(() => {
    const metadata = new MediaMetadata({
      title: "T",
      artist: "A",
      album: "B",
      artwork: [
        { src: "a.png", sizes: "96x96", type: "image/png" },
        { src: "/b.png" },
      ],
    });
    media.metadata = metadata;
    const chapters: unknown = Reflect.get(metadata, "chapterInfo");
    return [
      metadata.artwork,
      Object.isFrozen(metadata.artwork),
      Object.isFrozen(metadata.artwork[0]),
      Object.is(metadata.artwork, Reflect.get(metadata, "artwork")),
      chapters,
      media.metadata === metadata,
    ];
  });
  attempt(() => {
    media.metadata = null;
    return media.metadata;
  });
  attempt(() => Reflect.construct(MediaMetadata, [5]));
  attempt(() => new MediaMetadata({ artwork: [{ src: "http://[x" }] }));
  attempt(() => Reflect.construct(MediaMetadata, [{ artwork: [{}] }]));
  attempt(() => Reflect.construct(MediaMetadata, [{ artwork: 5 }]));
  attempt(() => Reflect.construct(MediaMetadata, [{ artwork: [5] }]));
  attempt(() => {
    const metadata = new MediaMetadata();
    return [metadata.title, metadata.artist, metadata.album, metadata.artwork];
  });
  attempt(() => {
    const metadata = new MediaMetadata({ artwork: [{ src: "a" }] });
    metadata.artwork = [];
    try {
      metadata.artwork = [{ src: "http://[x" }];
    } catch {
      return metadata.artwork.map((image) => image.src);
    }
    return null;
  });
  attempt(() => {
    const metadata = Reflect.construct(MediaMetadata, [
      {
        artwork: [{ src: "x", sizes: 5, type: null }],
        title: { toString: () => "T" },
      },
    ]) as MediaMetadata;
    return [metadata.title, metadata.artwork];
  });
  attempt(() => {
    const metadata = Reflect.construct(MediaMetadata, [
      {
        chapterInfo: [
          { title: "c", startTime: 3, artwork: [{ src: "z" }] },
          {},
        ],
      },
    ]) as { chapterInfo: ReadonlyArray<ChapterLike> };
    const [first] = metadata.chapterInfo;
    return [
      Object.is(metadata.chapterInfo, Reflect.get(metadata, "chapterInfo")),
      Object.isFrozen(metadata.chapterInfo),
      first?.title,
      first?.startTime,
      first?.artwork,
      first instanceof Chapters,
    ];
  });
  attempt(() => {
    const result = media.setMicrophoneActive(true);
    return [
      String(result),
      Object.getPrototypeOf(result) === Promise.prototype,
    ];
  });
  return out;
}

it("matches Chromium's MediaSession and MediaMetadata", async () => {
  session.app = launch(Media, { url: "http://localhost/" });
  const page = await browser.newPage(PHONE);
  await page.route("http://localhost/**", async (route) =>
    route.fulfill({
      body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
      contentType: "text/html",
    }),
  );
  await page.goto("http://localhost/");
  const expected = await page.evaluate(`(${String(surface)})()`);
  await page.close();
  expect(surface()).toEqual(expected);
});

it("publishes the session of audible media and runs its actions", async () => {
  session.app = launch(Media, { url: "http://localhost/" });
  const app = session.app;
  const audio = new Audio(`${BASE}tone.mp3`);
  document.body.append(audio);
  const button = document.createElement("button");
  document.body.append(button);
  const started = new Promise<void>((resolve) => {
    button.addEventListener("click", () => {
      void audio.play().then(resolve);
    });
  });
  app.tap(button);
  await started;
  await new Promise((resolve) => setTimeout(resolve, 50));
  const media = navigator.mediaSession;
  media.metadata = new MediaMetadata({
    title: "Song",
    artist: "Band",
    album: "Record",
    artwork: [
      { src: "/small.png", sizes: "96x96" },
      { src: "file:///skip.png" },
    ],
  });
  const seen: Array<unknown> = [];
  media.setActionHandler("nexttrack", (details) => {
    seen.push(details);
  });
  media.setActionHandler("seekto", (details) => {
    seen.push(details);
  });
  media.setPositionState({ duration: 30, position: 4, playbackRate: 1 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const latest = app.mediaSession.states.at(-1);
  expect(latest).toMatchObject({
    isActive: true,
    isPlaying: true,
    title: "Song",
    artist: "Band",
    album: "Record",
    artwork: [{ src: "http://localhost/small.png", sizes: "96x96", type: "" }],
    actions: ["play", "pause", "nexttrack", "seekto"],
    duration: 30,
    rate: 1,
  });
  const paused = new Promise((resolve) => {
    audio.addEventListener("pause", resolve, { once: true });
  });
  app.mediaSession.act({ action: "nexttrack", seekTime: 0, seekOffset: 0 });
  app.mediaSession.act({ action: "seekto", seekTime: 12, seekOffset: 0 });
  app.mediaSession.act({ action: "pause", seekTime: 0, seekOffset: 0 });
  await paused;
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(seen).toEqual([
    { action: "nexttrack" },
    { action: "seekto", seekTime: 12 },
  ]);
  expect(audio.paused).toBe(true);
  expect(app.mediaSession.states.at(-1)).toMatchObject({
    isActive: true,
    isPlaying: false,
  });
  audio.remove();
  media.playbackState = "none";
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(app.mediaSession.states.at(-1)?.isActive).toBe(false);
});

it("sends only the artwork that the page's policy allows", async () => {
  session.app = launch(Media, {
    url: "http://localhost/",
    contentSecurityPolicy: "img-src 'self'",
  });
  const app = session.app;
  const blocked: Array<string> = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    if (event.effectiveDirective === "img-src") blocked.push(event.blockedURI);
  });
  const audio = new Audio(`${BASE}tone.mp3`);
  document.body.append(audio);
  const button = document.createElement("button");
  document.body.append(button);
  const started = new Promise<void>((resolve) => {
    button.addEventListener("click", () => {
      void audio.play().then(resolve);
    });
  });
  app.tap(button);
  await started;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: "Song",
    artwork: [{ src: "/own.png" }, { src: "https://other.test/art.png" }],
  });
  navigator.mediaSession.playbackState = "playing";
  await vi.waitFor(() => {
    expect(app.mediaSession.states.at(-1)).toMatchObject({ title: "Song" });
  });
  navigator.mediaSession.playbackState = "none";
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(app.mediaSession.states.at(-1)?.artwork).toEqual([
    { src: "http://localhost/own.png", sizes: "", type: "" },
  ]);
  expect(blocked).toEqual(["https://other.test/art.png"]);
});
