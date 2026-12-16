import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route("https://app.test/**", async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto("https://app.test/");
const cdp = await page.context().newCDPSession(page);

afterAll(async () => {
  await browser.close();
});

async function probe(): Promise<string> {
  type Anything = Record<string, unknown> &
    (new (...args: Array<unknown>) => Anything) & { prototype: object };
  const out: Record<string, unknown> = {};
  const global = (name: string): Anything =>
    Reflect.get(globalThis, name) as Anything;
  const own = (target: object): Array<string> =>
    Reflect.ownKeys(target)
      .map(String)
      .toSorted((a, b) => a.localeCompare(b));
  const attempt = (body: () => unknown): unknown => {
    try {
      const value = body();
      return ["ok", value === undefined ? "undefined" : value];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const settle = async (body: () => unknown): Promise<unknown> => {
    try {
      const value = body();
      if (!(value instanceof Promise)) return ["sync", value ?? null];
      try {
        return ["resolved", await value];
      } catch (error) {
        return ["rejected", (error as Error).name, (error as Error).message];
      }
    } catch (error) {
      return ["threw", (error as Error).name, (error as Error).message];
    }
  };
  out.interfaces = [
    "SpeechSynthesis",
    "SpeechSynthesisUtterance",
    "SpeechSynthesisVoice",
    "SpeechSynthesisEvent",
    "SpeechSynthesisErrorEvent",
    "SpeechRecognition",
    "SpeechRecognitionEvent",
    "SpeechRecognitionErrorEvent",
    "SpeechRecognitionPhrase",
    "SpeechGrammar",
    "SpeechGrammarList",
  ].map((name) => [
    name,
    global(name).length,
    own(global(name).prototype),
    own(global(name)).filter(
      (key) => !["length", "name", "prototype"].includes(key),
    ),
    (Object.getPrototypeOf(global(name).prototype) as object).constructor.name,
  ]);
  out.hidden = [
    "SpeechRecognitionResult",
    "SpeechRecognitionResultList",
    "SpeechRecognitionAlternative",
  ].map((name) => typeof Reflect.get(globalThis, name));
  out.aliases = [
    ["webkitSpeechGrammar", "SpeechGrammar"],
    ["webkitSpeechGrammarList", "SpeechGrammarList"],
    ["webkitSpeechRecognition", "SpeechRecognition"],
    ["webkitSpeechRecognitionError", "SpeechRecognitionErrorEvent"],
    ["webkitSpeechRecognitionEvent", "SpeechRecognitionEvent"],
  ].map(([alias = "", name = ""]) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, alias);
    return [
      descriptor?.value === global(name),
      descriptor?.enumerable,
      descriptor?.writable,
    ];
  });
  const synthesisDescriptor =
    Object.getOwnPropertyDescriptor(globalThis, "speechSynthesis") ??
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(globalThis) as object,
      "speechSynthesis",
    );
  out.synthesisGlobal = [
    typeof synthesisDescriptor?.get,
    synthesisDescriptor?.enumerable,
    Reflect.get(globalThis, "speechSynthesis") === speechSynthesis,
    Object.prototype.toString.call(speechSynthesis),
  ];
  out.constructors = [
    attempt(() => new (global("SpeechSynthesis"))()),
    attempt(() => new (global("SpeechSynthesisVoice"))()),
    attempt(() => Reflect.apply(global("SpeechSynthesisUtterance"), null, [])),
    attempt(() => new (global("SpeechSynthesisEvent"))("x")),
    attempt(() => new (global("SpeechSynthesisEvent"))("x", {})),
    attempt(() => new (global("SpeechSynthesisEvent"))("x", { utterance: {} })),
    attempt(
      () =>
        new (global("SpeechSynthesisErrorEvent"))("x", {
          utterance: new SpeechSynthesisUtterance(),
        }),
    ),
    attempt(
      () =>
        new (global("SpeechSynthesisErrorEvent"))("x", {
          utterance: new SpeechSynthesisUtterance(),
          error: "bogus",
        }),
    ),
    attempt(() => new (global("SpeechRecognitionEvent"))()),
    attempt(() => new (global("SpeechRecognitionEvent"))("x", { results: {} })),
    attempt(() => new (global("SpeechRecognitionPhrase"))()),
    attempt(() => new (global("SpeechRecognitionPhrase"))("a", 11)),
    attempt(() => new (global("SpeechRecognitionPhrase"))("a", -1)),
    attempt(() => new (global("SpeechRecognitionPhrase"))("a", NaN)),
  ];
  const utterance = new SpeechSynthesisUtterance("hello world");
  const blank = new SpeechSynthesisUtterance();
  out.utterance = [
    utterance.text,
    blank.text,
    new SpeechSynthesisUtterance(undefined).text,
    new SpeechSynthesisUtterance(null as unknown as string).text,
    utterance.lang,
    utterance.voice,
    utterance.volume,
    utterance.rate,
    utterance.pitch,
    utterance.onstart,
  ];
  utterance.volume = 5;
  utterance.rate = 20;
  utterance.pitch = -1;
  out.clamped = [utterance.volume, utterance.rate, utterance.pitch];
  utterance.volume = 0.3;
  utterance.rate = 0.01;
  utterance.pitch = 1.7;
  out.fround = [utterance.volume, utterance.rate, utterance.pitch];
  out.setters = [
    attempt(() => {
      utterance.rate = NaN;
    }),
    attempt(() => {
      utterance.volume = Infinity;
    }),
    attempt(() => {
      utterance.voice = {} as SpeechSynthesisVoice;
    }),
    attempt(() => {
      utterance.voice = null;
      return utterance.voice;
    }),
  ];
  const event = new SpeechSynthesisEvent("x", {
    utterance,
    bubbles: true,
    cancelable: true,
    charIndex: 3,
    charLength: -1,
    elapsedTime: 1.1,
    name: "n",
  });
  out.event = [
    event.bubbles,
    event.cancelable,
    event.charIndex,
    event.charLength,
    event.elapsedTime,
    event.name,
    event.utterance === utterance,
    event.isTrusted,
  ];
  const errorEvent = new SpeechSynthesisErrorEvent("e", {
    utterance,
    error: "canceled",
  });
  out.errorEvent = [
    errorEvent.error,
    errorEvent instanceof SpeechSynthesisEvent,
    errorEvent.charIndex,
  ];
  out.synthesis = [
    speechSynthesis.speaking,
    speechSynthesis.pending,
    speechSynthesis.paused,
    speechSynthesis.onvoiceschanged,
    Array.isArray(speechSynthesis.getVoices()),
    attempt(() =>
      Reflect.apply(
        Reflect.get(SpeechSynthesis.prototype, "speak") as () => void,
        speechSynthesis,
        [],
      ),
    ),
    attempt(() => speechSynthesis.speak({} as SpeechSynthesisUtterance)),
    attempt(() =>
      Reflect.apply(
        Reflect.get(SpeechSynthesis.prototype, "getVoices") as () => void,
        {},
        [],
      ),
    ),
    attempt(() => speechSynthesis.resume()),
  ];
  const first = new SpeechSynthesisUtterance("first");
  const second = new SpeechSynthesisUtterance("second");
  const heard: Array<string> = [];
  second.addEventListener("error", (event) => {
    heard.push(`second ${event.error}`);
  });
  second.addEventListener("end", () => heard.push("second end"));
  speechSynthesis.speak(first);
  const one = [
    speechSynthesis.speaking,
    speechSynthesis.pending,
    speechSynthesis.paused,
  ];
  speechSynthesis.speak(second);
  const two = [
    speechSynthesis.speaking,
    speechSynthesis.pending,
    speechSynthesis.paused,
  ];
  speechSynthesis.cancel();
  const none = [
    speechSynthesis.speaking,
    speechSynthesis.pending,
    speechSynthesis.paused,
  ];
  await new Promise((resolve) => setTimeout(resolve, 100));
  out.queue = [one, two, none, heard];
  type Phrase = { phrase: string; boost: number };
  type Grammar = { src: unknown; weight: unknown };
  type GrammarList = Record<number, Grammar | undefined> & {
    length: number;
    item: (index: number) => Grammar | null;
    addFromString: (source: string, weight?: number) => void;
    addFromUri: (source: string, weight?: number) => void;
  };
  type Recognition = EventTarget & {
    lang: unknown;
    continuous: boolean;
    interimResults: boolean;
    maxAlternatives: number;
    unspokenPunctuation: boolean;
    quality: unknown;
    processLocally: boolean;
    phrases: unknown;
    grammars: unknown;
    onresult: unknown;
    stop: () => void;
    abort: () => void;
  };
  type Options = { langs?: Array<string>; quality?: string };
  type RecognitionType = (new () => Recognition) & {
    available: (options?: Options) => Promise<string>;
    install: (options?: Options) => Promise<boolean>;
  };
  type Detail = Event & {
    error: string;
    message: string;
    resultIndex: number;
    results: unknown;
  };
  const Recognizer = global("SpeechRecognition") as unknown as RecognitionType;
  const PhraseType = global("SpeechRecognitionPhrase") as unknown as new (
    phrase: string,
    boost?: number,
  ) => Phrase;
  const GrammarType = global("SpeechGrammar") as unknown as new () => Grammar;
  const GrammarListType = global(
    "SpeechGrammarList",
  ) as unknown as new () => GrammarList;
  const ResultEvent = global("SpeechRecognitionEvent") as unknown as new (
    type: string,
    init?: Record<string, unknown>,
  ) => Detail;
  const ErrorEvent = global("SpeechRecognitionErrorEvent") as unknown as new (
    type: string,
    init?: Record<string, unknown>,
  ) => Detail;
  const recognition = new Recognizer();
  const list = (): Array<Phrase> => recognition.phrases as Array<Phrase>;
  const grammarsOf = (): GrammarList => recognition.grammars as GrammarList;
  out.recognition = [
    recognition.lang,
    recognition.continuous,
    recognition.interimResults,
    recognition.maxAlternatives,
    recognition.unspokenPunctuation,
    recognition.quality,
    recognition.processLocally,
    Array.isArray(recognition.phrases),
    list().length,
    Reflect.get(recognition, "phrases") === recognition.phrases,
    Object.prototype.toString.call(recognition.grammars),
    grammarsOf().length,
    recognition.onresult,
  ];
  recognition.maxAlternatives = -1;
  const wrapped = recognition.maxAlternatives;
  recognition.maxAlternatives = 2.7;
  const truncated = recognition.maxAlternatives;
  recognition.quality = "bogus";
  const quality = recognition.quality;
  recognition.quality = "dictation";
  recognition.lang = null;
  out.recognitionSetters = [
    wrapped,
    truncated,
    quality,
    recognition.quality,
    recognition.lang,
    attempt(() => {
      recognition.grammars = {};
    }),
    attempt(() => {
      recognition.phrases = "x";
    }),
    attempt(() => list().push("x" as unknown as Phrase)),
  ];
  const phrase = new PhraseType("hello", 2.5);
  list().push(phrase);
  const pushed = [list().length, list()[0] === phrase];
  recognition.phrases = [phrase, phrase];
  out.phrases = [
    phrase.phrase,
    phrase.boost,
    new PhraseType("x").boost,
    new PhraseType("x", 1.1).boost,
    pushed,
    list().length,
  ];
  const errors: Array<unknown> = [];
  recognition.addEventListener("error", (event) => {
    const error = event as Detail;
    errors.push([
      error.error,
      error.message,
      error.isTrusted,
      error.constructor.name,
    ]);
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  recognition.phrases = [];
  await new Promise((resolve) => setTimeout(resolve, 50));
  out.phraseErrors = errors;
  const grammars = new GrammarListType();
  grammars.addFromString("<grammar>a b</grammar>", 2);
  grammars.addFromUri("foo.grxml");
  grammars.addFromUri("https://x.test/a b", 0.5);
  const grammar = new GrammarType();
  const defaults = [grammar.src, grammar.weight];
  grammar.src = "rel";
  out.grammars = [
    grammars.length,
    grammars[0]?.src,
    grammars[0]?.weight,
    grammars.item(1)?.src,
    grammars.item(1)?.weight,
    grammars[2]?.src,
    grammars[2]?.weight,
    grammars.item(5),
    grammars[5],
    own(grammars),
    defaults,
    grammar.src,
    attempt(() => {
      grammar.weight = Infinity;
    }),
    attempt(() => Reflect.apply(grammars.addFromString, grammars, [])),
    attempt(() => Reflect.apply(grammars.item, grammars, [])),
  ];
  out.available = [
    await settle(async () =>
      Reflect.apply(Recognizer.available, Recognizer, []),
    ),
    await settle(async () => Recognizer.available({})),
    await settle(async () => Recognizer.available({ langs: [] })),
    await settle(async () => Recognizer.available({ langs: ["en-US"] })),
    await settle(async () =>
      Recognizer.available({ langs: ["en-US"], quality: "x" }),
    ),
    await settle(async () => Recognizer.install({ langs: ["en-US"] })),
    await settle(async () => Recognizer.install({ langs: [] })),
  ];
  out.idle = [
    await settle(() => {
      recognition.stop();
    }),
    await settle(() => {
      recognition.abort();
    }),
  ];
  const resultEvent = new ResultEvent("result");
  const errorInit = new ErrorEvent("error", {
    error: "network",
    message: "m",
    bubbles: true,
  });
  out.recognitionEvents = [
    resultEvent.resultIndex,
    resultEvent.results,
    resultEvent.bubbles,
    errorInit.error,
    errorInit.message,
    errorInit.bubbles,
    new ErrorEvent("x").error,
    new ResultEvent("x", { resultIndex: 4, results: null }).resultIndex,
  ];
  return JSON.stringify(out);
}

async function chromiumAnswer(isGesture: boolean): Promise<unknown> {
  const answer = await cdp.send("Runtime.evaluate", {
    expression: `(${probe.toString()})()`,
    awaitPromise: true,
    returnByValue: true,
    userGesture: isGesture,
  });
  return JSON.parse(answer.result.value as string) as unknown;
}

it("matches Chromium's Web Speech API surface, defaults, and errors", async () => {
  const app = render(Counter, { url: "https://app.test/" });
  expect(JSON.parse(await probe())).toEqual(await chromiumAnswer(false));
  app.tap(app.byText("Count: 0"));
  expect(JSON.parse(await probe())).toEqual(await chromiumAnswer(true));
  await app.destroy();
});
