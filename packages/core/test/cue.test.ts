import { render } from "@nativium/svelte/headless";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { displayCues, timeMarchesOn } from "#dom/text-tracks";
import Counter from "./fixtures/Counter.svelte";

const apps: Array<Headless> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

it("styles cue text with ::cue and ::cue() rules as Chromium does", async () => {
  apps.push(render(Counter));
  const style = document.createElement("style");
  style.textContent = [
    "video { color: blue; font-family: serif }",
    "video::cue { color: rgb(255, 0, 0); font-size: 20px }",
    "video::cue(b) { color: rgb(0, 255, 0); background: rgb(0, 0, 255) }",
    "video::cue(.x) { text-decoration: underline }",
    "video::cue(v[voice=Bob]) { color: rgb(255, 255, 0) }",
    "video::cue(i) { font-style: normal; opacity: 0.5 }",
    "video::cue(:lang(fr)) { text-decoration: line-through }",
  ].join("\n");
  document.head.append(style);
  const video = document.createElement("video");
  video.style.cssText = "display: block; width: 320px; height: 180px";
  document.body.append(video);
  const track = video.addTextTrack("subtitles", "", "en");
  track.mode = "showing";
  track.addCue(
    new VTTCue(
      0,
      10,
      "Aa <b>Bb</b> <c.x>Cc</c> <v Bob>Dd</v> <i>Ee</i> <lang fr>Ff</lang>",
    ),
  );
  video.src = pathToFileURL(
    path.resolve(
      import.meta.dirname,
      "../../../apps/lab/public/media/clip.webm",
    ),
  ).href;
  await new Promise((resolve) => {
    video.addEventListener("loadedmetadata", resolve, { once: true });
  });
  timeMarchesOn(video as never);
  const runs = displayCues(video as never)[0]?.runs ?? [];
  const summary = runs
    .filter((run) => run.text.trim() !== "")
    .map((run) => [
      run.text.trim(),
      run.color.map((channel) => Math.round(channel * 100) / 100),
      run.background.map((channel) => Math.round(channel * 100) / 100),
      run.size,
      run.bold,
      run.italic,
      run.underline,
      run.through,
    ]);
  expect(summary).toEqual([
    ["Aa", [1, 0, 0, 1], [0, 0, 0, 0.8], 20, false, false, false, false],
    ["Bb", [0, 1, 0, 1], [0, 0, 1, 1], 20, true, false, false, false],
    ["Cc", [1, 0, 0, 1], [0, 0, 0, 0.8], 20, false, false, true, false],
    ["Dd", [1, 1, 0, 1], [0, 0, 0, 0.8], 20, false, false, false, false],
    ["Ee", [1, 0, 0, 0.5], [0, 0, 0, 0.8], 20, false, false, false, false],
    ["Ff", [1, 0, 0, 1], [0, 0, 0, 0.8], 20, false, false, false, true],
  ]);
  expect(
    [
      "::cue",
      "::cue(b)",
      "::cue(v[voice=Bob])",
      "::cue(b i)",
      "::cue(b > i)",
    ].map((selector) => CSS.supports(`selector(${selector})`)),
  ).toEqual([true, true, true, false, false]);
});

it("gives cue runs the font family, text shadows, and outlines Chromium computes", async () => {
  apps.push(render(Counter));
  const style = document.createElement("style");
  style.textContent = [
    "video { font-family: serif; text-shadow: 1px 2px 3px rgb(255, 0, 0); outline: 4px solid rgb(9, 9, 9) }",
    "video::cue { outline: 1px solid rgb(0, 0, 255) }",
    "video::cue(c.k) { font-family: monospace; outline: 2px dashed rgb(0, 255, 0); text-shadow: none }",
    "video::cue(b) { opacity: 0.5 }",
  ].join("\n");
  document.head.append(style);
  const video = document.createElement("video");
  video.style.cssText = "display: block; width: 320px; height: 180px";
  document.body.append(video);
  const track = video.addTextTrack("subtitles", "", "en");
  track.mode = "showing";
  track.addCue(new VTTCue(0, 10, "Aa <c.k>Bb <b>Cc</b></c> Dd"));
  video.src = pathToFileURL(
    path.resolve(
      import.meta.dirname,
      "../../../apps/lab/public/media/clip.webm",
    ),
  ).href;
  await new Promise((resolve) => {
    video.addEventListener("loadedmetadata", resolve, { once: true });
  });
  timeMarchesOn(video as never);
  const box = displayCues(video as never)[0];
  expect(
    box?.runs.map((run) => [
      run.text,
      run.family,
      run.shadows.map((shadow) => [
        shadow.x,
        shadow.y,
        shadow.blur,
        shadow.color,
      ]),
    ]),
  ).toEqual([
    ["Aa ", "sans-serif", [[1, 2, 3, [1, 0, 0, 1]]]],
    ["Bb ", "monospace", []],
    ["Cc", "monospace", []],
    [" Dd", "sans-serif", [[1, 2, 3, [1, 0, 0, 1]]]],
  ]);
  expect(box?.outlines).toEqual([
    {
      start: 0,
      end: 11,
      width: 1,
      offset: 0,
      style: "solid",
      color: [0, 0, 1, 1],
    },
    {
      start: 3,
      end: 8,
      width: 2,
      offset: 0,
      style: "dashed",
      color: [0, 1, 0, 1],
    },
  ]);
});
