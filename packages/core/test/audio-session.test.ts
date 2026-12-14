import { render } from "@nativium/svelte/headless";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import Media from "./fixtures/media/Media.svelte";

const BASE = pathToFileURL(
  `${path.resolve(import.meta.dirname, "../../../apps/lab/public/media")}/`,
).href;
const session: { app: Headless | null } = { app: null };

type AudioSessionLike = EventTarget & {
  type: string;
  readonly state: string;
  onstatechange: ((event: Event) => void) | null;
};

function audioSession(): AudioSessionLike {
  return Reflect.get(navigator, "audioSession") as AudioSessionLike;
}

type AudioSessionClass = (new () => object) & { prototype: object };

function audioSessionClass(): AudioSessionClass {
  return Reflect.get(globalThis, "AudioSession") as AudioSessionClass;
}

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

async function task(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

it("has the audio session interface of the Audio Session spec", async () => {
  session.app = render(Media, { url: "http://localhost/" });
  const AudioSession = audioSessionClass();
  const audio = audioSession();
  expect(audioSession()).toBe(audio);
  expect(Object.getPrototypeOf(audio)).toBe(AudioSession.prototype);
  expect(audio).toBeInstanceOf(EventTarget);
  expect(Object.prototype.toString.call(audio)).toBe("[object AudioSession]");
  expect(Object.keys(AudioSession.prototype)).toEqual([
    "type",
    "state",
    "onstatechange",
  ]);
  expect(() => new AudioSession()).toThrow(TypeError);
  expect(() => {
    Reflect.get(AudioSession.prototype, "type", AudioSession.prototype);
  }).toThrow(TypeError);
  expect([audio.type, audio.state, audio.onstatechange]).toEqual([
    "auto",
    "inactive",
    null,
  ]);
  Reflect.set(audio, "type", "loud");
  expect(audio.type).toBe("auto");
  audio.type = "play-and-record";
  expect(audio.type).toBe("play-and-record");
  await task();
});

it("applies only the last type set in a task", async () => {
  session.app = render(Media, { url: "http://localhost/" });
  const audio = audioSession();
  audio.type = "playback";
  audio.type = "ambient";
  await task();
  audio.type = "transient";
  audio.type = "ambient";
  await task();
  audio.type = "transient-solo";
  await task();
  expect(session.app.audioSession.types.slice(-2)).toEqual([
    "ambient",
    "transient-solo",
  ]);
});

it("activates while media plays and pauses it through an interruption", async () => {
  session.app = render(Media, { url: "http://localhost/" });
  const app = session.app;
  const audio = audioSession();
  const states: Array<string> = [];
  audio.addEventListener("statechange", (event) => {
    states.push(`${event.type} ${audio.state}`);
  });
  const element = new Audio(`${BASE}tone.mp3`);
  document.body.append(element);
  const button = document.createElement("button");
  document.body.append(button);
  const started = new Promise<void>((resolve) => {
    button.addEventListener("click", () => {
      void element.play().then(resolve);
    });
  });
  app.tap(button);
  await started;
  await task();
  expect(states).toEqual(["statechange active"]);
  app.audioSession.interrupt();
  await task();
  expect([audio.state, element.paused]).toEqual(["interrupted", true]);
  const resumed = new Promise((resolve) => {
    element.addEventListener("playing", resolve, { once: true });
  });
  app.audioSession.resume();
  await resumed;
  expect(audio.state).toBe("active");
  const deactivated = new Promise((resolve) => {
    audio.addEventListener("statechange", resolve, { once: true });
  });
  element.pause();
  await deactivated;
  expect(states).toEqual([
    "statechange active",
    "statechange interrupted",
    "statechange active",
    "statechange inactive",
  ]);
  element.remove();
});
