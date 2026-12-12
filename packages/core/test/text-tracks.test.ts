import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { afterAll, afterEach, expect, inject, it } from "vitest";
import type { Headless } from "@sveltenative/core/headless";
import { render } from "@sveltenative/core/headless";
import Media from "./fixtures/media/Media.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");
const MEDIA = path.resolve(
  import.meta.dirname,
  "../../../apps/lab/public/media",
);
const browser = await chromium.connect(inject("chromium"));
const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

afterAll(async () => {
  await browser.close();
});

async function tracks(source: string): Promise<Array<unknown>> {
  const log: Array<unknown> = [];
  const attempt = (label: string, run: () => unknown): void => {
    try {
      const result = run();
      log.push([label, result === undefined ? "ok" : structuredClone(result)]);
    } catch (error) {
      log.push([
        label,
        error instanceof Error ? `${error.name}: ${error.message}` : "thrown",
      ]);
    }
  };
  const sorted = (value: object): Array<string> =>
    Object.getOwnPropertyNames(value).toSorted((a, b) => a.localeCompare(b));
  const cueFields = (cue: VTTCue): Array<unknown> => [
    cue.id,
    cue.startTime,
    cue.endTime,
    cue.text,
    cue.align,
    cue.line,
    cue.position,
    cue.size,
    cue.vertical,
    cue.snapToLines,
    cue.pauseOnExit,
    cue.track === null,
  ];
  const html = (cue: VTTCue): Array<unknown> => {
    const out: Array<unknown> = [];
    const walk = (node: Node): unknown =>
      node.nodeType === 3
        ? node.textContent
        : [
            node.nodeName,
            node instanceof Element
              ? [...node.attributes].map((a) => `${a.name}=${a.value}`)
              : [],
            [...node.childNodes].map((child) => walk(child)),
          ];
    for (const node of cue.getCueAsHTML().childNodes) out.push(walk(node));
    return out;
  };
  attempt("surface", () => [
    sorted(TextTrack.prototype),
    sorted(TextTrackCue.prototype),
    sorted(VTTCue.prototype),
    sorted(TextTrackCueList.prototype),
    sorted(TextTrackList.prototype),
    sorted(HTMLTrackElement.prototype),
    sorted(TrackEvent.prototype),
    VTTCue.length,
    TrackEvent.length,
    HTMLTrackElement.LOADED,
    sorted(HTMLMediaElement.prototype).filter((name) => /text/i.test(name)),
  ]);
  attempt("cue illegal", () => Reflect.construct(TextTrackCue, []));
  attempt("cue args", () => Reflect.construct(VTTCue, [1, 2]));
  attempt("cue nan", () => new VTTCue(NaN, 2, "x"));
  attempt("cue end nan", () => new VTTCue(0, NaN, "x"));
  attempt("cue end -inf", () => new VTTCue(0, -Infinity, "x"));
  const cue = new VTTCue(
    1,
    2,
    "<b>x</b> &amp; <i.loud.big>y</i> <v Bob>hi</v> <00:00:01.500>t <c.k>c</c><ruby>r<rt>t</rt></ruby> <lang en>e</lang> <u>u</u>&lt;&gt;&nbsp;&lrm;",
  );
  attempt("cue new", () => cueFields(cue));
  attempt("cue html", () => html(cue));
  attempt("line 5", () => {
    cue.line = 5;
    return cue.line;
  });
  attempt("line auto", () => {
    Reflect.set(cue, "line", "auto");
    return cue.line;
  });
  attempt("line str", () => {
    Reflect.set(cue, "line", "top");
    return cue.line;
  });
  attempt("line nan", () => {
    cue.line = NaN;
    return cue.line;
  });
  attempt("position 101", () => {
    cue.position = 101;
    return cue.position;
  });
  attempt("position 40", () => {
    cue.position = 40;
    return cue.position;
  });
  attempt("position auto", () => {
    Reflect.set(cue, "position", "auto");
    return cue.position;
  });
  attempt("size -1", () => {
    cue.size = -1;
    return cue.size;
  });
  attempt("size 30", () => {
    cue.size = 30;
    return cue.size;
  });
  attempt("align bogus", () => {
    Reflect.set(cue, "align", "bogus");
    return cue.align;
  });
  attempt("align right", () => {
    cue.align = "right";
    return cue.align;
  });
  attempt("vertical", () => {
    cue.vertical = "rl";
    Reflect.set(cue, "vertical", "x");
    return cue.vertical;
  });
  attempt("snap", () => {
    cue.snapToLines = false;
    return cue.snapToLines;
  });
  attempt("start", () => {
    cue.startTime = 0.25;
    cue.endTime = 0.1;
    return [cue.startTime, cue.endTime];
  });
  attempt("end inf", () => {
    cue.endTime = Infinity;
    return cue.endTime;
  });
  attempt("end nan", () => {
    cue.endTime = NaN;
    return cue.endTime;
  });
  attempt("start inf", () => {
    cue.startTime = Infinity;
    return cue.startTime;
  });
  attempt("text", () => {
    cue.text = "plain";
    return html(cue);
  });
  const video = document.createElement("video");
  video.muted = true;
  const events: Array<unknown> = [];
  const note = (entry: unknown): void => {
    events.push(entry);
  };
  const time = (): number => Math.round(video.currentTime * 10) / 10;
  video.textTracks.addEventListener("addtrack", (event) =>
    note(["addtrack", event.track?.label, event.constructor.name]),
  );
  video.textTracks.addEventListener("removetrack", (event) =>
    note(["removetrack", event.track?.label]),
  );
  video.textTracks.addEventListener("change", () =>
    note(["change", [...video.textTracks].map((t) => t.mode)]),
  );
  attempt("media", () => [
    video.textTracks.length,
    video.textTracks.onchange,
    String(video.textTracks),
  ]);
  attempt("kind bogus", () =>
    video.addTextTrack(Reflect.get({ k: "bogus" }, "k") as TextTrackKind),
  );
  attempt("kind missing", () =>
    Reflect.apply(
      Reflect.get(video, "addTextTrack") as () => unknown,
      video,
      [],
    ),
  );
  const added = video.addTextTrack("captions", "Added", "fr");
  attempt("added", () => [
    added.kind,
    added.label,
    added.language,
    added.id,
    added.mode,
    added.cues?.length,
    added.activeCues?.length,
    video.textTracks.length,
    video.textTracks[0] === added,
  ]);
  attempt("mode bogus", () => {
    Reflect.set(added, "mode", "bogus");
    return added.mode;
  });
  const free = new VTTCue(0.2, 0.9, "free");
  free.id = "f";
  attempt("addCue", () => {
    added.addCue(free);
    added.addCue(new VTTCue(0.1, 2, "early"));
    return [
      added.cues?.length,
      [...(added.cues ?? [])].map((c) => (c as VTTCue).text),
      free.track === added,
      added.cues?.getCueById("f") === free,
      added.cues?.getCueById("none"),
    ];
  });
  attempt("removeCue missing", () => added.removeCue(new VTTCue(0, 1, "x")));
  attempt("disabled", () => {
    added.mode = "disabled";
    return [added.cues, added.activeCues];
  });
  added.mode = "hidden";
  const vtt = [
    "WEBVTT - header text",
    "",
    "intro",
    "00:00:00.500 --> 00:00:02.000 align:start line:10% position:20% size:50%",
    "<b>Hello</b> &amp; world",
    "",
    "00:00:01.000 --> 00:00:03.000 vertical:rl line:-2 align:end",
    "Second",
    "line two",
    "",
    "NOTE a comment",
    "",
    "bad --> cue",
    "skipped",
    "",
    "00:03.000 --> 00:03.500 position:30%,line-left line:3,end",
    "Third",
  ].join("\n");
  const element = document.createElement("track");
  element.kind = "subtitles";
  element.label = "Subs";
  element.srclang = "en";
  element.default = true;
  element.src = `data:text/vtt,${encodeURIComponent(vtt)}`;
  attempt("element before", () => [
    element.readyState,
    element.track.mode,
    element.track.kind,
    element.track.label,
    element.track.language,
    element.track.cues?.length ?? null,
    Reflect.get(element, "NONE"),
  ]);
  const track = element.track;
  track.addEventListener("cuechange", () =>
    note([
      "cuechange",
      time(),
      [...(track.activeCues ?? [])].map((c) => c.id || (c as VTTCue).text),
    ]),
  );
  element.addEventListener("cuechange", () => note(["element cuechange"]));
  const loaded = new Promise<void>((resolve) => {
    element.addEventListener("load", () => {
      events.push(["load", element.readyState, track.mode]);
      resolve();
    });
    element.addEventListener("error", () => {
      events.push(["error", element.readyState]);
      resolve();
    });
  });
  video.append(element);
  attempt("appended", () => [
    video.textTracks.length,
    element.readyState,
    track.mode,
    video.textTracks[1] === track,
  ]);
  document.body.append(video);
  attempt("connected", () => [element.readyState, track.mode]);
  await loaded;
  attempt("cues", () =>
    [...(track.cues ?? [])].map((c) => cueFields(c as VTTCue)),
  );
  attempt("cue html 0", () => html(track.cues?.[0] as VTTCue));
  const loadedCues = [...(track.cues ?? [])];
  for (const item of loadedCues) {
    item.addEventListener("enter", () =>
      note(["enter", item.id || (item as VTTCue).text, time()]),
    );
    item.addEventListener("exit", () =>
      note(["exit", item.id || (item as VTTCue).text, time()]),
    );
  }
  video.src = source;
  await new Promise((resolve) => {
    video.addEventListener("loadedmetadata", resolve, { once: true });
  });
  const seek = async (to: number): Promise<void> => {
    video.currentTime = to;
    await new Promise((resolve) => {
      video.addEventListener("seeked", resolve, { once: true });
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 400);
    });
    events.push([
      "at",
      to,
      time(),
      video.readyState,
      [...(track.activeCues ?? [])].map((c) => c.id || (c as VTTCue).text),
      [...(added.activeCues ?? [])].map((c) => (c as VTTCue).text),
    ]);
  };
  await seek(1.5);
  await seek(3.2);
  await seek(0.6);
  element.remove();
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  attempt("removed", () => [
    video.textTracks.length,
    track.mode,
    element.readyState,
  ]);
  added.removeCue(free);
  attempt("after remove", () => [free.track, added.cues?.length]);
  track.mode = "showing";
  video.remove();
  log.push(["events", events]);
  return log;
}

it("matches Chromium's text tracks, WebVTT parsing, and cue timeline", async () => {
  const page = await browser.newPage(PHONE);
  await page.route("http://localhost/**", async (route) => {
    const url = route.request().url();
    if (url.endsWith(".webm"))
      return route.fulfill({
        path: path.join(MEDIA, "clip.webm"),
        contentType: "video/webm",
      });
    return route.fulfill({
      body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
      contentType: "text/html",
    });
  });
  await page.goto("http://localhost/");
  const expected: unknown = await page.evaluate(
    `(async () => (${String(tracks)})(URL.createObjectURL(await (await fetch("/clip.webm")).blob())))()`,
  );
  await page.close();
  session.app = render(Media, { url: "http://localhost/" });
  expect(
    await tracks(pathToFileURL(path.join(MEDIA, "clip.webm")).href),
  ).toEqual(expected);
}, 30_000);
