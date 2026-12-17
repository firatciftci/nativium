import { expect, it } from "vitest";
import type { HeadlessNatives } from "#headless-natives";
import { LINKED_FAMILIES } from "#native/linked";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

async function tick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

type Alternative = { transcript: string; confidence: number };
type Result = Iterable<Alternative> & { isFinal: boolean };
type Detail = Event & {
  name: string;
  charIndex: number;
  charLength: number;
  error: string;
  resultIndex: number;
  results: Iterable<Result>;
};
type Recognition = EventTarget & {
  lang: string;
  interimResults: boolean;
  processLocally: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type Options = { langs: Array<string>; processLocally: boolean };
type RecognitionType = (new () => Recognition) & {
  available: (options: Options) => Promise<string>;
  install: (options: Options) => Promise<boolean>;
};

function recognizer(name = "SpeechRecognition"): RecognitionType {
  return Reflect.get(globalThis, name) as RecognitionType;
}

function describe(type: string, detail: Detail): unknown {
  if (type === "boundary")
    return [type, detail.name, detail.charIndex, detail.charLength];
  if (type === "error") return [type, detail.error];
  if (type !== "result") return type;
  return [
    type,
    detail.resultIndex,
    [...detail.results].map((result) => [
      result.isFinal,
      [...result].map((item) => [item.transcript, item.confidence]),
    ]),
  ];
}

function record(target: EventTarget, types: Array<string>): Array<unknown> {
  const log: Array<unknown> = [];
  for (const type of types)
    target.addEventListener(type, (event) => {
      log.push(describe(type, event as Detail));
    });
  return log;
}

const SPOKEN = ["start", "end", "error", "pause", "resume", "boundary"];
const HEARD = [
  "start",
  "audiostart",
  "soundstart",
  "speechstart",
  "speechend",
  "soundend",
  "audioend",
  "result",
  "nomatch",
  "error",
  "end",
];

it("speaks a queue of utterances through the platform synthesizer", async () => {
  const app = launch(Counter);
  const first = new SpeechSynthesisUtterance("hello world");
  const refused = record(first, SPOKEN);
  speechSynthesis.speak(first);
  expect(refused).toEqual([["error", "not-allowed"]]);
  expect(speechSynthesis.speaking).toBe(false);
  app.tap(app.byText("Count: 0"));
  expect(speechSynthesis.getVoices()).toEqual([]);
  const changed: Array<number> = [];
  speechSynthesis.onvoiceschanged = () => {
    changed.push(speechSynthesis.getVoices().length);
  };
  await tick();
  const [voice] = speechSynthesis.getVoices();
  expect(changed).toEqual([2]);
  expect([
    voice?.voiceURI,
    voice?.name,
    voice?.lang,
    voice?.localService,
    voice?.default,
  ]).toEqual([
    "English United States",
    "English United States",
    "en_US",
    true,
    true,
  ]);
  first.voice = voice ?? null;
  first.rate = 2;
  refused.length = 0;
  const second = new SpeechSynthesisUtterance("second");
  const queued = record(second, SPOKEN);
  speechSynthesis.speak(first);
  speechSynthesis.speak(second);
  expect([speechSynthesis.speaking, speechSynthesis.pending]).toEqual([
    true,
    true,
  ]);
  expect(app.speech.spoken.map((request) => request.text)).toEqual([
    "hello world",
  ]);
  expect(app.speech.current).toMatchObject({
    voiceURI: "English United States",
    rate: 2,
    volume: 1,
    pitch: 1,
  });
  await tick();
  app.speech.word(6, 5);
  speechSynthesis.pause();
  await tick();
  expect(speechSynthesis.paused).toBe(true);
  speechSynthesis.resume();
  await tick();
  expect(speechSynthesis.paused).toBe(false);
  app.speech.finish();
  expect(refused).toEqual([
    "start",
    ["boundary", "word", 6, 5],
    "pause",
    "resume",
    "end",
  ]);
  expect(app.speech.current?.text).toBe("second");
  await tick();
  speechSynthesis.cancel();
  expect(speechSynthesis.speaking).toBe(false);
  await tick();
  expect(queued).toEqual(["start", ["error", "interrupted"]]);
  await app.destroy();
});

it("holds utterances while paused and stops speaking when the page is hidden", async () => {
  const app = launch(Counter);
  app.tap(app.byText("Count: 0"));
  speechSynthesis.pause();
  const held = new SpeechSynthesisUtterance("held");
  const log = record(held, SPOKEN);
  speechSynthesis.speak(held);
  await tick();
  expect(app.speech.current).toBeNull();
  speechSynthesis.resume();
  expect(app.speech.current?.text).toBe("held");
  await tick();
  app.setHidden(true);
  await tick();
  expect(log).toEqual(["start", ["error", "interrupted"]]);
  const hidden = new SpeechSynthesisUtterance("hidden");
  const skipped = record(hidden, SPOKEN);
  speechSynthesis.speak(hidden);
  await tick();
  expect(skipped).toEqual(["end"]);
  expect(speechSynthesis.speaking).toBe(false);
  app.setHidden(false);
  app.speech.setVoices([]);
  await app.destroy();
});

it("recognizes speech and aggregates final and interim results", async () => {
  const app = launch(Counter);
  app.permissions.set("microphone", "granted");
  const Recognizer = recognizer("webkitSpeechRecognition");
  const recognition = new Recognizer();
  recognition.lang = "en-US";
  recognition.interimResults = true;
  const log = record(recognition, HEARD);
  recognition.start();
  expect(() => {
    recognition.start();
  }).toThrow("recognition has already started.");
  await tick();
  await tick();
  expect(app.speech.listening).toMatchObject({
    lang: "en-US",
    hasInterimResults: true,
    isContinuous: false,
    maxAlternatives: 1,
    quality: "command",
  });
  app.speech.hear("soundstart");
  app.speech.recognize([
    { isFinal: false, alternatives: [{ transcript: "hel", confidence: 0.5 }] },
  ]);
  app.speech.recognize([
    { isFinal: true, alternatives: [{ transcript: "hello", confidence: 0.9 }] },
    { isFinal: false, alternatives: [{ transcript: "wor", confidence: 0.4 }] },
  ]);
  app.speech.hear("soundend");
  recognition.stop();
  await tick();
  expect(log).toEqual([
    "start",
    "audiostart",
    "soundstart",
    "speechstart",
    ["result", 0, [[false, [["hel", 0.5]]]]],
    [
      "result",
      0,
      [
        [true, [["hello", Math.fround(0.9)]]],
        [false, [["wor", Math.fround(0.4)]]],
      ],
    ],
    "speechend",
    "soundend",
    "audioend",
    "end",
  ]);
  log.length = 0;
  recognition.start();
  await tick();
  await tick();
  recognition.abort();
  await tick();
  expect(log).toEqual(["start", "audiostart", ["error", "aborted"], "end"]);
  log.length = 0;
  app.permissions.set("microphone", "denied");
  recognition.start();
  await tick();
  await tick();
  expect(log).toEqual([["error", "not-allowed"], "end"]);
  await app.destroy();
});

it("checks on-device availability before listening locally", async () => {
  const app = launch(Counter);
  app.permissions.set("microphone", "granted");
  const Recognizer = recognizer();
  const recognition = new Recognizer();
  recognition.lang = "tr-TR";
  recognition.processLocally = true;
  const log = record(recognition, HEARD);
  recognition.start();
  await tick();
  expect(log).toEqual([["error", "language-not-supported"]]);
  expect(
    await Recognizer.available({ langs: ["tr-TR"], processLocally: true }),
  ).toBe("unavailable");
  app.speech.availability["tr-TR"] = "downloadable";
  await expect(
    Recognizer.install({ langs: ["tr-TR"], processLocally: true }),
  ).rejects.toThrow(
    'Requires handling a user gesture when availability is "downloadable".',
  );
  app.tap(app.byText("Count: 0"));
  expect(
    await Recognizer.install({ langs: ["tr-TR"], processLocally: true }),
  ).toBe(true);
  recognition.start();
  await tick();
  await tick();
  expect(app.speech.listening).toMatchObject({ lang: "tr-TR", isLocal: true });
  recognition.abort();
  await tick();
  await app.destroy();
});

it("leaves the speech modules unbound at startup when the build didn't link them", async () => {
  Reflect.set(globalThis, LINKED_FAMILIES, []);
  const app = launch(Counter);
  try {
    const natives = app.natives as HeadlessNatives;
    expect(natives.isBound("sn.speech")).toBe(false);
    expect(natives.isBound("sn.recognition")).toBe(false);
  } finally {
    Reflect.deleteProperty(globalThis, LINKED_FAMILIES);
    await app.destroy();
  }
});
