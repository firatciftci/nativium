import { hasFamily, useFamily } from "#native/linked";
import {
  permissionSource,
  registerPermission,
  sourceRequest,
  sourceState,
} from "#native/permissions";
import type {
  RecognitionAvailability,
  RecognitionQuality,
  RecognitionResult,
  RecognitionUpdate,
} from "./recognition.native.ts";
import type {
  SpeechProgress,
  SpeechRequest,
  SpeechVoice,
} from "./speech.native.ts";
import {
  consumeActivation,
  dispatch,
  DOMException,
  Event,
  EventTarget,
  isAutoplayAllowed,
  missingArguments,
  trust,
  userActivation,
  withEventHandlers,
} from "./events.ts";
import { idl, slotted } from "./idl.ts";
import Recognition from "./recognition.native.ts";
import Synthesis from "./speech.native.ts";

const INTERNAL = Symbol("speech");
const NOT_SET = -1;
const UTTERANCE = "SpeechSynthesisUtterance";
const SYNTHESIS_ERRORS = new Set([
  "canceled",
  "interrupted",
  "audio-busy",
  "audio-hardware",
  "network",
  "synthesis-unavailable",
  "synthesis-failed",
  "language-unavailable",
  "voice-unavailable",
  "text-too-long",
  "invalid-argument",
  "not-allowed",
]);
const QUALITIES = new Set(["command", "dictation", "conversation"]);

function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" && value != null) || typeof value === "function"
  );
}

function float(value: unknown, failure: string): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(`${failure}The provided float value is non-finite.`);
  return Math.fround(number);
}

function unsignedLong(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  const integer = Math.trunc(number) % 2 ** 32;
  return integer < 0 ? integer + 2 ** 32 : integer;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

function setterFailure(owner: string, name: string): string {
  return `Failed to set the '${name}' property on '${owner}': `;
}

function constructFailure(
  owner: string,
  dictionary: string,
  key: string,
): string {
  return `Failed to construct '${owner}': Failed to read the '${key}' property from '${dictionary}': `;
}

function completeURL(value: unknown): string {
  try {
    return new URL(String(value), document.baseURI).href;
  } catch {
    return "";
  }
}

function iterable(type: { prototype: object }): void {
  Object.defineProperty(type.prototype, Symbol.iterator, {
    value: Array.prototype.values,
    writable: true,
    configurable: true,
  });
}

function later(task: () => void): void {
  setTimeout(task, 0);
}

type VoiceSlot = SpeechVoice;

const voiceSlots = slotted<VoiceSlot>();

export class SpeechSynthesisVoice {
  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal("SpeechSynthesisVoice");
    voiceSlots.slots.set(this, args[1] as VoiceSlot);
  }

  get voiceURI(): string {
    return voiceSlots.slot(this).voiceURI;
  }

  get name(): string {
    return voiceSlots.slot(this).name;
  }

  get lang(): string {
    return voiceSlots.slot(this).lang;
  }

  get localService(): boolean {
    return voiceSlots.slot(this).isLocal;
  }

  get default(): boolean {
    return voiceSlots.slot(this).isDefault;
  }
}

idl(SpeechSynthesisVoice);

function voiceOf(value: unknown): SpeechSynthesisVoice | null {
  if (value == null) return null;
  if (!voiceSlots.slots.has(value))
    throw new TypeError(
      `${setterFailure(UTTERANCE, "voice")}Failed to convert value to 'SpeechSynthesisVoice'.`,
    );
  return value as SpeechSynthesisVoice;
}

type UtteranceSlot = {
  text: string;
  lang: string;
  voice: SpeechSynthesisVoice | null;
  volume: number;
  rate: number;
  pitch: number;
  startTime: number;
  id: number;
  isFinished: boolean;
};

const utterances = slotted<UtteranceSlot>();

export class SpeechSynthesisUtterance extends EventTarget {
  declare onstart: ((event: Event) => void) | null;
  declare onend: ((event: Event) => void) | null;
  declare onerror: ((event: Event) => void) | null;
  declare onpause: ((event: Event) => void) | null;
  declare onresume: ((event: Event) => void) | null;
  declare onmark: ((event: Event) => void) | null;
  declare onboundary: ((event: Event) => void) | null;

  constructor(...args: Array<unknown>) {
    super();
    utterances.slots.set(this, {
      text: args[0] === undefined ? "" : String(args[0]),
      lang: "",
      voice: null,
      volume: NOT_SET,
      rate: NOT_SET,
      pitch: NOT_SET,
      startTime: 0,
      id: 0,
      isFinished: false,
    });
  }

  get text(): string {
    return utterances.slot(this).text;
  }

  set text(value: unknown) {
    utterances.slot(this).text = String(value);
  }

  get lang(): string {
    return utterances.slot(this).lang;
  }

  set lang(value: unknown) {
    utterances.slot(this).lang = String(value);
  }

  get voice(): SpeechSynthesisVoice | null {
    return utterances.slot(this).voice;
  }

  set voice(value: unknown) {
    utterances.slot(this).voice = voiceOf(value);
  }

  get volume(): number {
    const { volume } = utterances.slot(this);
    return volume === NOT_SET ? 1 : volume;
  }

  set volume(value: unknown) {
    const slot = utterances.slot(this);
    slot.volume = clamp(float(value, setterFailure(UTTERANCE, "volume")), 0, 1);
  }

  get rate(): number {
    const { rate } = utterances.slot(this);
    return rate === NOT_SET ? 1 : rate;
  }

  set rate(value: unknown) {
    const slot = utterances.slot(this);
    slot.rate = clamp(
      float(value, setterFailure(UTTERANCE, "rate")),
      Math.fround(0.1),
      10,
    );
  }

  get pitch(): number {
    const { pitch } = utterances.slot(this);
    return pitch === NOT_SET ? 1 : pitch;
  }

  set pitch(value: unknown) {
    const slot = utterances.slot(this);
    slot.pitch = clamp(float(value, setterFailure(UTTERANCE, "pitch")), 0, 2);
  }
}

withEventHandlers(SpeechSynthesisUtterance, [
  "start",
  "end",
  "error",
  "pause",
  "resume",
  "mark",
  "boundary",
]);
idl(SpeechSynthesisUtterance);

type SynthesisEventSlot = {
  utterance: SpeechSynthesisUtterance;
  charIndex: number;
  charLength: number;
  elapsedTime: number;
  name: string;
  error: string;
};

const synthesisEvents = slotted<SynthesisEventSlot>();

function readSynthesisInit(
  owner: string,
  dictionary: string,
  init: unknown,
): SynthesisEventSlot {
  const source = isObject(init) ? (init as Record<string, unknown>) : {};
  const charIndex = source.charIndex;
  const charLength = source.charLength;
  const elapsedTime = source.elapsedTime;
  const name = source.name;
  const utterance = source.utterance;
  if (utterance === undefined)
    throw new TypeError(
      `${constructFailure(owner, dictionary, "utterance")}Required member is undefined.`,
    );
  if (!utterances.slots.has(utterance as object))
    throw new TypeError(
      `${constructFailure(owner, dictionary, "utterance")}Failed to convert value to 'SpeechSynthesisUtterance'.`,
    );
  return {
    utterance: utterance as SpeechSynthesisUtterance,
    charIndex: charIndex === undefined ? 0 : unsignedLong(charIndex),
    charLength: charLength === undefined ? 0 : unsignedLong(charLength),
    elapsedTime:
      elapsedTime === undefined
        ? 0
        : float(
            elapsedTime,
            constructFailure(owner, dictionary, "elapsedTime"),
          ),
    name: name === undefined ? "" : String(name),
    error: "",
  };
}

export class SpeechSynthesisEvent extends Event {
  constructor(type: unknown, init: unknown) {
    const isError =
      new.target === SpeechSynthesisErrorEvent ||
      Object.prototype.isPrototypeOf.call(
        SpeechSynthesisErrorEvent.prototype,
        new.target.prototype,
      );
    const owner = isError
      ? "SpeechSynthesisErrorEvent"
      : "SpeechSynthesisEvent";
    if (arguments.length < 2)
      throw missingArguments(owner, 2, arguments.length);
    const text = String(type);
    const slot = readSynthesisInit(owner, `${owner}Init`, init);
    if (isError) {
      const error = (init as Record<string, unknown>).error;
      const failure = constructFailure(owner, `${owner}Init`, "error");
      if (error === undefined)
        throw new TypeError(`${failure}Required member is undefined.`);
      const code = String(error);
      if (!SYNTHESIS_ERRORS.has(code))
        throw new TypeError(
          `${failure}The provided value '${code}' is not a valid enum value of type SpeechSynthesisErrorCode.`,
        );
      slot.error = code;
    }
    super(text);
    synthesisEvents.slots.set(this, slot);
  }

  get utterance(): SpeechSynthesisUtterance {
    return synthesisEvents.slot(this).utterance;
  }

  get charIndex(): number {
    return synthesisEvents.slot(this).charIndex;
  }

  get charLength(): number {
    return synthesisEvents.slot(this).charLength;
  }

  get elapsedTime(): number {
    return synthesisEvents.slot(this).elapsedTime;
  }

  get name(): string {
    return synthesisEvents.slot(this).name;
  }
}

idl(SpeechSynthesisEvent);

export class SpeechSynthesisErrorEvent extends SpeechSynthesisEvent {
  get error(): string {
    return synthesisEvents.slot(this).error;
  }
}

idl(SpeechSynthesisErrorEvent);

type Queued = { request: SpeechRequest; utterance: SpeechSynthesisUtterance };

const controller: {
  isPaused: boolean;
  current: Queued | null;
  waiting: Array<Queued>;
  nextId: number;
  isHidden: boolean;
  isListening: boolean;
} = {
  isPaused: false,
  current: null,
  waiting: [],
  nextId: 1,
  isHidden: false,
  isListening: false,
};

type SynthesisSlot = {
  queue: Array<SpeechSynthesisUtterance>;
  isPaused: boolean;
  voices: Array<SpeechSynthesisVoice>;
  isBound: boolean;
};

const syntheses = slotted<SynthesisSlot>();
const installed: { synthesis: SpeechSynthesis | null } = { synthesis: null };

function elapsed(utterance: SpeechSynthesisUtterance): number {
  return Math.fround(
    performance.now() - utterances.slot(utterance).startTime * 1000,
  );
}

function fireSynthesisEvent(
  utterance: SpeechSynthesisUtterance,
  type: string,
  charIndex: number,
  charLength: number,
  name: string,
): void {
  const event = new SpeechSynthesisEvent(type, {
    utterance,
    charIndex,
    charLength,
    elapsedTime: elapsed(utterance),
    name,
  });
  trust(event);
  dispatch(utterance, event);
}

function fireSynthesisError(
  utterance: SpeechSynthesisUtterance,
  error: string,
): void {
  const event = new SpeechSynthesisErrorEvent("error", {
    utterance,
    elapsedTime: elapsed(utterance),
    error,
  });
  trust(event);
  dispatch(utterance, event);
}

function stripSsml(text: string): string {
  if (!text.includes("<?xml")) return text;
  try {
    const parsed = new DOMParser().parseFromString(text, "application/xml");
    const root = parsed.documentElement;
    if (
      root.localName !== "speak" ||
      parsed.querySelector("parsererror") != null
    )
      return text;
    return root.textContent;
  } catch {
    return text;
  }
}

function controllerSpeak(queued: Queued): void {
  if (controller.isHidden) {
    later(() => {
      finishUtterance(queued.utterance, "end");
    });
    return;
  }
  if (controller.isPaused || controller.current != null) {
    controller.waiting.push(queued);
    return;
  }
  speakNow(queued);
}

function speakNow(queued: Queued): void {
  controller.current = queued;
  Synthesis.speak({ ...queued.request, text: stripSsml(queued.request.text) });
}

function speakNext(): void {
  if (controller.isPaused) return;
  const next = controller.waiting.shift();
  if (next != null && controller.current == null) speakNow(next);
}

function controllerStop(): void {
  controller.isPaused = false;
  const { current } = controller;
  if (current != null) {
    controller.current = null;
    Synthesis.stop();
    later(() => {
      finishUtterance(current.utterance, "interrupted");
    });
  }
  const waiting = controller.waiting.splice(0);
  for (const queued of waiting)
    later(() => {
      finishUtterance(queued.utterance, "canceled");
    });
}

function controllerPause(): void {
  if (controller.isPaused) return;
  controller.isPaused = true;
  if (controller.current != null) Synthesis.pause();
}

function controllerResume(): void {
  if (!controller.isPaused) return;
  controller.isPaused = false;
  if (controller.current != null) Synthesis.resume();
  else speakNext();
}

function progressed(progress: SpeechProgress): void {
  const { current } = controller;
  if (current?.request.id !== progress.id) return;
  const { utterance } = current;
  const synthesis = installed.synthesis;
  switch (progress.kind) {
    case "start": {
      fireSynthesisEvent(utterance, "start", 0, 0, "");
      return;
    }
    case "word":
    case "sentence": {
      fireSynthesisEvent(
        utterance,
        "boundary",
        progress.charIndex,
        progress.charLength,
        progress.kind,
      );
      return;
    }
    case "pause": {
      if (synthesis != null) syntheses.slot(synthesis).isPaused = true;
      fireSynthesisEvent(utterance, "pause", 0, 0, "");
      return;
    }
    case "resume": {
      if (synthesis != null) syntheses.slot(synthesis).isPaused = false;
      fireSynthesisEvent(utterance, "resume", 0, 0, "");
      return;
    }
    case "end":
    case "error": {
      controller.current = null;
      finishUtterance(utterance, progress.kind === "end" ? "end" : "failed");
      speakNext();
    }
  }
}

function finishUtterance(
  utterance: SpeechSynthesisUtterance,
  outcome: "end" | "failed" | "interrupted" | "canceled",
): void {
  const slot = utterances.slot(utterance);
  slot.isFinished = true;
  const synthesis = installed.synthesis;
  if (synthesis == null) return;
  const state = syntheses.slot(synthesis);
  let shouldStart = false;
  if (utterance === state.queue[0]) {
    state.queue.shift();
    shouldStart = state.queue.length > 0;
  }
  if (outcome === "end") fireSynthesisEvent(utterance, "end", 0, 0, "");
  else
    fireSynthesisError(
      utterance,
      outcome === "failed" ? "synthesis-failed" : outcome,
    );
  if (shouldStart && state.queue.length > 0) startSpeaking(synthesis);
}

function loadVoices(synthesis: SpeechSynthesis): void {
  const state = syntheses.slot(synthesis);
  if (state.isBound) return;
  state.isBound = true;
  later(() => {
    const voices = Synthesis.voices();
    if (voices.length > 0) setVoices(synthesis, voices);
  });
}

function setVoices(
  synthesis: SpeechSynthesis,
  voices: Array<SpeechVoice>,
): void {
  syntheses.slot(synthesis).voices = voices.map(
    (voice) => new SpeechSynthesisVoice(INTERNAL, voice),
  );
  const event = new Event("voiceschanged");
  trust(event);
  dispatch(synthesis, event);
}

function voicesChanged(): void {
  const synthesis = installed.synthesis;
  if (synthesis == null || !syntheses.slot(synthesis).isBound) return;
  setVoices(synthesis, Synthesis.voices());
}

function startSpeaking(synthesis: SpeechSynthesis): void {
  const state = syntheses.slot(synthesis);
  const utterance = state.queue[0];
  if (utterance == null) return;
  const slot = utterances.slot(utterance);
  slot.startTime = performance.now() / 1000;
  state.isPaused = false;
  loadVoices(synthesis);
  slot.isFinished = false;
  slot.id = controller.nextId;
  controller.nextId += 1;
  controllerSpeak({
    utterance,
    request: {
      id: slot.id,
      text: slot.text,
      lang: slot.lang,
      voiceURI: slot.voice == null ? "" : voiceSlots.slot(slot.voice).voiceURI,
      volume: utterance.volume,
      rate: utterance.rate,
      pitch: utterance.pitch,
    },
  });
}

export class SpeechSynthesis extends EventTarget {
  declare onvoiceschanged: ((event: Event) => void) | null;

  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal("SpeechSynthesis");
    super();
    syntheses.slots.set(this, {
      queue: [],
      isPaused: false,
      voices: [],
      isBound: false,
    });
  }

  get pending(): boolean {
    return syntheses.slot(this).queue.length > 1;
  }

  get speaking(): boolean {
    return syntheses.slot(this).queue.length > 0;
  }

  get paused(): boolean {
    return syntheses.slot(this).isPaused;
  }

  speak(...args: Array<unknown>): void {
    syntheses.slot(this);
    if (args.length === 0)
      throw missingArguments("SpeechSynthesis", 1, 0, "speak");
    const utterance = args[0];
    if (!utterances.slots.has(utterance as object))
      throw new TypeError(
        "Failed to execute 'speak' on 'SpeechSynthesis': parameter 1 is not of type 'SpeechSynthesisUtterance'.",
      );
    const spoken = utterance as SpeechSynthesisUtterance;
    if (!isAutoplayAllowed()) {
      fireSynthesisError(spoken, "not-allowed");
      return;
    }
    const state = syntheses.slot(this);
    state.queue.push(spoken);
    if (state.queue.length === 1) startSpeaking(this);
  }

  cancel(): void {
    const state = syntheses.slot(this);
    state.queue.length = 0;
    loadVoices(this);
    controllerStop();
  }

  pause(): void {
    const state = syntheses.slot(this);
    if (state.isPaused) return;
    loadVoices(this);
    controllerPause();
  }

  resume(): void {
    const state = syntheses.slot(this);
    if (state.queue.length === 0) return;
    loadVoices(this);
    controllerResume();
  }

  getVoices(): Array<SpeechSynthesisVoice> {
    const state = syntheses.slot(this);
    loadVoices(this);
    return [...state.voices];
  }
}

withEventHandlers(SpeechSynthesis, ["voiceschanged"]);
idl(SpeechSynthesis);

const RECOGNITION = "SpeechRecognition";

type GrammarSlot = { src: string; weight: number };

const grammars = slotted<GrammarSlot>();

export class SpeechGrammar {
  constructor(...args: Array<unknown>) {
    const [token, src, weight] = args;
    grammars.slots.set(
      this,
      token === INTERNAL
        ? { src: String(src), weight: Number(weight) }
        : { src: "", weight: 1 },
    );
  }

  get src(): string {
    return grammars.slot(this).src;
  }

  set src(value: unknown) {
    grammars.slot(this).src = completeURL(value);
  }

  get weight(): number {
    return grammars.slot(this).weight;
  }

  set weight(value: unknown) {
    grammars.slot(this).weight = float(
      value,
      setterFailure("SpeechGrammar", "weight"),
    );
  }
}

idl(SpeechGrammar);

const grammarLists = slotted<{ items: Array<SpeechGrammar> }>();

function addGrammar(list: SpeechGrammarList, grammar: SpeechGrammar): void {
  const { items } = grammarLists.slot(list);
  const index = items.length;
  items.push(grammar);
  Object.defineProperty(list, index, {
    get: () => grammar,
    enumerable: true,
    configurable: true,
  });
}

function grammarWeight(args: Array<unknown>, method: string): number {
  return args[1] === undefined
    ? 1
    : float(args[1], `Failed to execute '${method}' on 'SpeechGrammarList': `);
}

export class SpeechGrammarList {
  constructor() {
    grammarLists.slots.set(this, { items: [] });
  }

  get length(): number {
    return grammarLists.slot(this).items.length;
  }

  item(...args: Array<unknown>): SpeechGrammar | null {
    const { items } = grammarLists.slot(this);
    if (args.length === 0)
      throw missingArguments("SpeechGrammarList", 1, 0, "item");
    return items[unsignedLong(args[0])] ?? null;
  }

  addFromUri(...args: Array<unknown>): void {
    grammarLists.slot(this);
    if (args.length === 0)
      throw missingArguments("SpeechGrammarList", 1, 0, "addFromUri");
    const weight = grammarWeight(args, "addFromUri");
    addGrammar(this, new SpeechGrammar(INTERNAL, completeURL(args[0]), weight));
  }

  addFromString(...args: Array<unknown>): void {
    grammarLists.slot(this);
    if (args.length === 0)
      throw missingArguments("SpeechGrammarList", 1, 0, "addFromString");
    const weight = grammarWeight(args, "addFromString");
    const encoded = encodeURI(String(args[0])).replaceAll("%25", "%");
    addGrammar(
      this,
      new SpeechGrammar(INTERNAL, `data:application/xml,${encoded}`, weight),
    );
  }
}

for (const [name, length] of [
  ["item", 1],
  ["addFromUri", 1],
  ["addFromString", 1],
] as const)
  Object.defineProperty(
    Reflect.get(SpeechGrammarList.prototype, name),
    "length",
    { value: length },
  );
idl(SpeechGrammarList);
iterable(SpeechGrammarList);

const phrases = slotted<{ phrase: string; boost: number }>();

export class SpeechRecognitionPhrase {
  constructor(...args: Array<unknown>) {
    if (args.length === 0)
      throw missingArguments("SpeechRecognitionPhrase", 1, 0);
    const phrase = String(args[0]);
    const boost =
      args[1] === undefined
        ? 1
        : float(args[1], "Failed to construct 'SpeechRecognitionPhrase': ");
    if (boost < 0 || boost > 10)
      throw new DOMException(
        "Failed to construct 'SpeechRecognitionPhrase': Speech recognition phrase boost value must be inside the range [0, 10].",
        "SyntaxError",
      );
    phrases.slots.set(this, { phrase, boost });
  }

  get phrase(): string {
    return phrases.slot(this).phrase;
  }

  get boost(): number {
    return phrases.slot(this).boost;
  }
}

idl(SpeechRecognitionPhrase);

const alternatives = slotted<{ transcript: string; confidence: number }>();

class SpeechRecognitionAlternative {
  constructor(token: symbol, transcript: string, confidence: number) {
    if (token !== INTERNAL) throw illegal("SpeechRecognitionAlternative");
    alternatives.slots.set(this, {
      transcript,
      confidence: Math.fround(confidence),
    });
  }

  get transcript(): string {
    return alternatives.slot(this).transcript;
  }

  get confidence(): number {
    return alternatives.slot(this).confidence;
  }
}

idl(SpeechRecognitionAlternative);

function indexed<T>(target: object, items: Array<T>): void {
  for (const [index, item] of items.entries())
    Object.defineProperty(target, index, {
      value: item,
      enumerable: true,
      configurable: true,
    });
}

const results = slotted<{
  items: Array<SpeechRecognitionAlternative>;
  isFinal: boolean;
}>();

class SpeechRecognitionResult {
  constructor(token: symbol, record: RecognitionResult) {
    if (token !== INTERNAL) throw illegal("SpeechRecognitionResult");
    const items = record.alternatives.map(
      (alternative) =>
        new SpeechRecognitionAlternative(
          INTERNAL,
          alternative.transcript,
          alternative.confidence,
        ),
    );
    results.slots.set(this, { items, isFinal: record.isFinal });
    indexed(this, items);
  }

  get length(): number {
    return results.slot(this).items.length;
  }

  item(index: number): SpeechRecognitionAlternative | null {
    return results.slot(this).items[unsignedLong(index)] ?? null;
  }

  get isFinal(): boolean {
    return results.slot(this).isFinal;
  }
}

idl(SpeechRecognitionResult);
iterable(SpeechRecognitionResult);

const resultLists = slotted<{ items: Array<SpeechRecognitionResult> }>();

class SpeechRecognitionResultList {
  constructor(token: symbol, items: Array<SpeechRecognitionResult>) {
    if (token !== INTERNAL) throw illegal("SpeechRecognitionResultList");
    resultLists.slots.set(this, { items });
    indexed(this, items);
  }

  get length(): number {
    return resultLists.slot(this).items.length;
  }

  item(index: number): SpeechRecognitionResult | null {
    return resultLists.slot(this).items[unsignedLong(index)] ?? null;
  }
}

idl(SpeechRecognitionResultList);
iterable(SpeechRecognitionResultList);

const recognitionEvents = slotted<{
  resultIndex: number;
  results: SpeechRecognitionResultList | null;
}>();

export class SpeechRecognitionEvent extends Event {
  constructor(type: unknown, init: unknown = {}) {
    if (arguments.length === 0)
      throw missingArguments("SpeechRecognitionEvent", 1, 0);
    const source = isObject(init) ? (init as Record<string, unknown>) : {};
    const text = String(type);
    const rawIndex = source.resultIndex;
    const resultIndex = rawIndex === undefined ? 0 : unsignedLong(rawIndex);
    const raw = source.results;
    if (raw != null && !resultLists.slots.has(raw))
      throw new TypeError(
        `${constructFailure("SpeechRecognitionEvent", "SpeechRecognitionEventInit", "results")}Failed to convert value to 'SpeechRecognitionResultList'.`,
      );
    super(text, init as EventInit);
    recognitionEvents.slots.set(this, {
      resultIndex,
      results: (raw as SpeechRecognitionResultList | null | undefined) ?? null,
    });
  }

  get resultIndex(): number {
    return recognitionEvents.slot(this).resultIndex;
  }

  get results(): SpeechRecognitionResultList | null {
    return recognitionEvents.slot(this).results;
  }
}

idl(SpeechRecognitionEvent);

const recognitionErrors = slotted<{ error: string; message: string }>();

export class SpeechRecognitionErrorEvent extends Event {
  constructor(type: unknown, init: unknown = {}) {
    if (arguments.length === 0)
      throw missingArguments("SpeechRecognitionErrorEvent", 1, 0);
    const source = isObject(init) ? (init as Record<string, unknown>) : {};
    const text = String(type);
    const error = source.error;
    const message = source.message;
    super(text, init as EventInit);
    recognitionErrors.slots.set(this, {
      error: error === undefined ? "" : String(error),
      message: message === undefined ? "" : String(message),
    });
  }

  get error(): string {
    return recognitionErrors.slot(this).error;
  }

  get message(): string {
    return recognitionErrors.slot(this).message;
  }
}

idl(SpeechRecognitionErrorEvent);

function grammarListOf(value: unknown): SpeechGrammarList {
  if (!isObject(value) || !grammarLists.slots.has(value))
    throw new TypeError(
      `${setterFailure(RECOGNITION, "grammars")}Failed to convert value to 'SpeechGrammarList'.`,
    );
  return value as SpeechGrammarList;
}

type RecognitionSlot = {
  grammars: SpeechGrammarList;
  lang: string;
  isContinuous: boolean;
  hasInterimResults: boolean;
  hasPunctuation: boolean;
  maxAlternatives: number;
  quality: RecognitionQuality;
  isLocal: boolean;
  phrases: Array<SpeechRecognitionPhrase>;
  observed: Array<SpeechRecognitionPhrase>;
  isPhrasesScheduled: boolean;
  isStarted: boolean;
  isStopping: boolean;
  isPending: boolean;
  id: number;
  finals: Array<SpeechRecognitionResult>;
};

const recognitions = slotted<RecognitionSlot>();
const sessions = new Map<number, SpeechRecognition>();
const recognitionState = { nextId: 1, isListening: false };

function phraseOf(value: unknown, failure: string): SpeechRecognitionPhrase {
  if (!phrases.slots.has(value as object))
    throw new TypeError(
      `${failure}Failed to convert value to 'SpeechRecognitionPhrase'.`,
    );
  return value as SpeechRecognitionPhrase;
}

function phrasesChanged(recognition: SpeechRecognition): void {
  const slot = recognitions.slot(recognition);
  if (slot.isPhrasesScheduled) return;
  slot.isPhrasesScheduled = true;
  later(() => {
    slot.isPhrasesScheduled = false;
    if (slot.phrases.length > 0 && !slot.isLocal)
      fireError(recognition, "phrases-not-supported");
  });
}

function observedPhrases(
  recognition: SpeechRecognition,
  list: Array<SpeechRecognitionPhrase>,
): Array<SpeechRecognitionPhrase> {
  return new Proxy(list, {
    set(array, key, value: unknown) {
      const isIndex = typeof key === "string" && /^\d+$/.test(key);
      const isSet = Reflect.set(
        array,
        key,
        isIndex ? phraseOf(value, "") : value,
      );
      if (isIndex || key === "length") phrasesChanged(recognition);
      return isSet;
    },
    deleteProperty(array, key) {
      const isDeleted = Reflect.deleteProperty(array, key);
      phrasesChanged(recognition);
      return isDeleted;
    },
  });
}

function fire(recognition: SpeechRecognition, type: string): void {
  const event = new Event(type);
  trust(event);
  dispatch(recognition, event);
}

function fireError(recognition: SpeechRecognition, error: string): void {
  if (error === "no-match") {
    const event = new SpeechRecognitionEvent("nomatch", { results: null });
    trust(event);
    dispatch(recognition, event);
    return;
  }
  const event = new SpeechRecognitionErrorEvent("error", {
    error,
    message: "",
  });
  trust(event);
  dispatch(recognition, event);
}

function ended(recognition: SpeechRecognition): void {
  const slot = recognitions.slot(recognition);
  if (!slot.isStarted) return;
  sessions.delete(slot.id);
  slot.isStarted = false;
  slot.isStopping = false;
  fire(recognition, "end");
}

function retrieved(
  recognition: SpeechRecognition,
  records: Array<RecognitionResult>,
): void {
  const slot = recognitions.slot(recognition);
  const finals = records.filter((record) => record.isFinal);
  const provisional = records.filter((record) => !record.isFinal);
  const aggregated = [
    ...slot.finals,
    ...[...finals, ...provisional].map(
      (record) => new SpeechRecognitionResult(INTERNAL, record),
    ),
  ];
  slot.finals = aggregated.slice(0, aggregated.length - provisional.length);
  const event = new SpeechRecognitionEvent("result", {
    resultIndex: aggregated.length - records.length,
    results: new SpeechRecognitionResultList(INTERNAL, aggregated),
  });
  trust(event);
  dispatch(recognition, event);
}

function updated(update: RecognitionUpdate): void {
  const recognition = sessions.get(update.id);
  if (recognition == null) return;
  switch (update.stage) {
    case "start": {
      fire(recognition, "start");
      return;
    }
    case "audiostart": {
      fire(recognition, "audiostart");
      return;
    }
    case "soundstart": {
      fire(recognition, "soundstart");
      fire(recognition, "speechstart");
      return;
    }
    case "soundend": {
      fire(recognition, "speechend");
      fire(recognition, "soundend");
      return;
    }
    case "audioend": {
      fire(recognition, "audioend");
      return;
    }
    case "result": {
      retrieved(recognition, update.results);
      return;
    }
    case "error": {
      fireError(recognition, update.error);
      return;
    }
    case "end": {
      ended(recognition);
    }
  }
}

async function isMicrophoneAllowed(): Promise<boolean> {
  try {
    let state = await sourceState("microphone", "prompt");
    if (state === "prompt") state = await sourceRequest("microphone", "prompt");
    return state === "granted";
  } catch {
    return false;
  }
}

function startController(recognition: SpeechRecognition): void {
  const slot = recognitions.slot(recognition);
  if (!slot.isStarted || slot.isStopping) return;
  const { id } = slot;
  slot.isPending = true;
  void isMicrophoneAllowed().then((isAllowed) => {
    slot.isPending = false;
    if (!slot.isStarted || slot.id !== id) return;
    if (!isAllowed || slot.isStopping) {
      if (!isAllowed) fireError(recognition, "not-allowed");
      ended(recognition);
      return;
    }
    Recognition.start({
      id,
      lang: slot.lang,
      isContinuous: slot.isContinuous,
      hasInterimResults: slot.hasInterimResults,
      maxAlternatives: slot.maxAlternatives,
      isLocal: slot.isLocal,
      hasPunctuation: slot.hasPunctuation,
      quality: slot.quality,
      phrases: slot.phrases.map((phrase) => phrases.slot(phrase)),
    });
  });
}

function startInternal(recognition: SpeechRecognition): void {
  const slot = recognitions.slot(recognition);
  slot.finals = [];
  slot.isStarted = true;
  slot.isStopping = false;
  slot.id = recognitionState.nextId;
  recognitionState.nextId += 1;
  sessions.set(slot.id, recognition);
  startController(recognition);
}

function finish(recognition: SpeechRecognition, isAbort: boolean): void {
  const slot = recognitions.slot(recognition);
  if (!slot.isStarted || slot.isStopping) return;
  slot.isStopping = true;
  if (slot.isPending) return;
  if (isAbort) Recognition.abort(slot.id);
  else Recognition.stop(slot.id);
}

function readOptions(
  args: Array<unknown>,
  method: string,
): { langs: Array<string>; isLocal: boolean; quality: RecognitionQuality } {
  if (args.length === 0) throw missingArguments(RECOGNITION, 1, 0, method);
  const prefix = `Failed to execute '${method}' on 'SpeechRecognition': `;
  const options = args[0];
  if (options != null && !isObject(options))
    throw new TypeError(
      `${prefix}The provided value is not of type 'SpeechRecognitionOptions'.`,
    );
  const source = (options ?? {}) as Record<string, unknown>;
  const rawLangs = source.langs;
  const dictionary = `${prefix}Failed to read the '`;
  if (rawLangs === undefined)
    throw new TypeError(
      `${dictionary}langs' property from 'SpeechRecognitionOptions': Required member is undefined.`,
    );
  const iterator = isObject(rawLangs)
    ? (Reflect.get(rawLangs, Symbol.iterator) as unknown)
    : undefined;
  if (typeof iterator !== "function")
    throw new TypeError(
      `${dictionary}langs' property from 'SpeechRecognitionOptions': The provided value cannot be converted to a sequence.`,
    );
  const langs = [...(rawLangs as Iterable<unknown>)].map(String);
  const isLocal = Boolean(source.processLocally);
  const rawQuality = source.quality;
  const quality = rawQuality === undefined ? "command" : String(rawQuality);
  if (!QUALITIES.has(quality))
    throw new TypeError(
      `${dictionary}quality' property from 'SpeechRecognitionOptions': The provided value '${quality}' is not a valid enum value of type SpeechRecognitionQuality.`,
    );
  if (langs.length === 0)
    throw new TypeError(`${prefix}Langs array cannot be empty.`);
  return { langs, isLocal, quality: quality as RecognitionQuality };
}

export class SpeechRecognition extends EventTarget {
  static async available(...args: Array<unknown>): Promise<string> {
    const { langs, isLocal, quality } = readOptions(args, "available");
    if (!isLocal) return "available";
    useFamily("speech-recognition");
    return Recognition.available(langs, quality);
  }

  static async install(...args: Array<unknown>): Promise<boolean> {
    const { langs, isLocal, quality } = readOptions(args, "install");
    if (!isLocal) return false;
    useFamily("speech-recognition");
    const status: RecognitionAvailability = await Recognition.available(
      langs,
      quality,
    );
    if (status === "unavailable") return false;
    if (status === "downloadable") {
      if (!userActivation.isActive)
        throw new DOMException(
          'Requires handling a user gesture when availability is "downloadable".',
          "NotAllowedError",
        );
      consumeActivation();
    }
    return Recognition.install(langs, quality);
  }

  declare onaudiostart: ((event: Event) => void) | null;
  declare onsoundstart: ((event: Event) => void) | null;
  declare onspeechstart: ((event: Event) => void) | null;
  declare onspeechend: ((event: Event) => void) | null;
  declare onsoundend: ((event: Event) => void) | null;
  declare onaudioend: ((event: Event) => void) | null;
  declare onresult: ((event: Event) => void) | null;
  declare onnomatch: ((event: Event) => void) | null;
  declare onerror: ((event: Event) => void) | null;
  declare onstart: ((event: Event) => void) | null;
  declare onend: ((event: Event) => void) | null;

  constructor() {
    super();
    const list: Array<SpeechRecognitionPhrase> = [];
    recognitions.slots.set(this, {
      grammars: new SpeechGrammarList(),
      lang: "",
      isContinuous: false,
      hasInterimResults: false,
      hasPunctuation: false,
      maxAlternatives: 1,
      quality: "command",
      isLocal: false,
      phrases: list,
      observed: observedPhrases(this, list),
      isPhrasesScheduled: false,
      isStarted: false,
      isStopping: false,
      isPending: false,
      id: 0,
      finals: [],
    });
  }

  get grammars(): SpeechGrammarList {
    return recognitions.slot(this).grammars;
  }

  set grammars(value: unknown) {
    recognitions.slot(this).grammars = grammarListOf(value);
  }

  get lang(): string {
    return recognitions.slot(this).lang;
  }

  set lang(value: unknown) {
    recognitions.slot(this).lang = String(value);
  }

  get continuous(): boolean {
    return recognitions.slot(this).isContinuous;
  }

  set continuous(value: unknown) {
    recognitions.slot(this).isContinuous = Boolean(value);
  }

  get interimResults(): boolean {
    return recognitions.slot(this).hasInterimResults;
  }

  set interimResults(value: unknown) {
    recognitions.slot(this).hasInterimResults = Boolean(value);
  }

  get maxAlternatives(): number {
    return recognitions.slot(this).maxAlternatives;
  }

  set maxAlternatives(value: unknown) {
    recognitions.slot(this).maxAlternatives = unsignedLong(value);
  }

  get unspokenPunctuation(): boolean {
    return recognitions.slot(this).hasPunctuation;
  }

  set unspokenPunctuation(value: unknown) {
    recognitions.slot(this).hasPunctuation = Boolean(value);
  }

  get quality(): string {
    return recognitions.slot(this).quality;
  }

  set quality(value: unknown) {
    const slot = recognitions.slot(this);
    const text = String(value);
    if (QUALITIES.has(text)) slot.quality = text as RecognitionQuality;
  }

  get processLocally(): boolean {
    return recognitions.slot(this).isLocal;
  }

  set processLocally(value: unknown) {
    recognitions.slot(this).isLocal = Boolean(value);
  }

  get phrases(): Array<SpeechRecognitionPhrase> {
    return recognitions.slot(this).observed;
  }

  set phrases(value: unknown) {
    const slot = recognitions.slot(this);
    const failure = setterFailure(RECOGNITION, "phrases");
    const iterator = isObject(value)
      ? (Reflect.get(value, Symbol.iterator) as unknown)
      : undefined;
    if (typeof iterator !== "function")
      throw new TypeError(
        `${failure}The provided value cannot be converted to a sequence.`,
      );
    const next = [...(value as Iterable<unknown>)].map((item) =>
      phraseOf(item, failure),
    );
    slot.phrases.length = 0;
    slot.phrases.push(...next);
    phrasesChanged(this);
  }

  start(): void {
    const slot = recognitions.slot(this);
    if (slot.isStarted)
      throw new DOMException(
        "Failed to execute 'start' on 'SpeechRecognition': recognition has already started.",
        "InvalidStateError",
      );
    useFamily("speech-recognition");
    if (slot.isLocal && slot.lang !== "") {
      void Recognition.available([slot.lang], slot.quality)
        .catch(() => "unavailable")
        .then((status) => {
          if (slot.isStarted) return;
          if (status === "available") startInternal(this);
          else fireError(this, "language-not-supported");
        });
      return;
    }
    startInternal(this);
  }

  stop(): void {
    finish(this, false);
  }

  abort(): void {
    finish(this, true);
  }
}

withEventHandlers(SpeechRecognition, [
  "audiostart",
  "soundstart",
  "speechstart",
  "speechend",
  "soundend",
  "audioend",
  "result",
  "nomatch",
  "error",
  "start",
  "end",
]);
idl(SpeechRecognition);

function isSynthesisLinked(): boolean {
  return hasFamily("speech-synthesis") && Synthesis.supported;
}

function isRecognitionLinked(): boolean {
  return hasFamily("speech-recognition") && Recognition.supported;
}

export function speechVisibility(isHidden: boolean): void {
  if (controller.isHidden === isHidden) return;
  controller.isHidden = isHidden;
  if (isHidden && isSynthesisLinked() && controller.current != null) {
    const waiting = controller.waiting.splice(0);
    for (const queued of waiting)
      later(() => {
        finishUtterance(queued.utterance, "end");
      });
    controllerStop();
  }
  if (isHidden)
    for (const recognition of sessions.values()) recognition.abort();
}

export function installSpeech(): Record<string, unknown> {
  const members: Record<string, unknown> = {};
  if (isSynthesisLinked()) {
    controller.current = null;
    controller.waiting = [];
    controller.isPaused = false;
    controller.isHidden = false;
    if (!controller.isListening) {
      Synthesis.on("progress", progressed);
      Synthesis.on("voicesChanged", voicesChanged);
      controller.isListening = true;
    }
    const synthesis = new SpeechSynthesis(INTERNAL);
    installed.synthesis = synthesis;
    Object.defineProperty(members, "speechSynthesis", {
      get() {
        useFamily("speech-synthesis");
        return synthesis;
      },
      enumerable: true,
      configurable: true,
    });
  }
  if (isRecognitionLinked()) {
    sessions.clear();
    if (!recognitionState.isListening) {
      Recognition.on("update", updated);
      recognitionState.isListening = true;
    }
    if (permissionSource("microphone") == null)
      registerPermission("microphone", {
        state: async () => Recognition.microphone(false),
        request: async () => Recognition.microphone(true),
      });
  }
  return members;
}

export function speechInterfaces(): Record<string, unknown> {
  const globals: Record<string, unknown> = {};
  if (isSynthesisLinked())
    Object.assign(globals, {
      SpeechSynthesis,
      SpeechSynthesisErrorEvent,
      SpeechSynthesisEvent,
      SpeechSynthesisUtterance,
      SpeechSynthesisVoice,
    });
  if (isRecognitionLinked())
    Object.assign(globals, {
      SpeechGrammar,
      SpeechGrammarList,
      SpeechRecognition,
      SpeechRecognitionErrorEvent,
      SpeechRecognitionEvent,
      SpeechRecognitionPhrase,
    });
  return globals;
}

export function speechAliases(): void {
  for (const [alias, name] of [
    ["webkitSpeechGrammar", "SpeechGrammar"],
    ["webkitSpeechGrammarList", "SpeechGrammarList"],
    ["webkitSpeechRecognition", "SpeechRecognition"],
    ["webkitSpeechRecognitionError", "SpeechRecognitionErrorEvent"],
    ["webkitSpeechRecognitionEvent", "SpeechRecognitionEvent"],
  ] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    if (descriptor != null)
      Object.defineProperty(globalThis, alias, descriptor);
  }
}
