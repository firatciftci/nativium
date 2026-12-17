import type { SpeechProgressKind } from "./web/speech.native.ts";

type Emit = (module: string, event: string, detail: unknown) => void;

type HeadlessVoice = {
  voiceURI: string;
  name: string;
  lang: string;
  isLocal: boolean;
  isDefault: boolean;
};

type HeadlessSpeechRequest = {
  id: number;
  text: string;
  lang: string;
  voiceURI: string;
  volume: number;
  rate: number;
  pitch: number;
};

type HeadlessRecognitionRequest = {
  id: number;
  lang: string;
  isContinuous: boolean;
  hasInterimResults: boolean;
  maxAlternatives: number;
  isLocal: boolean;
  hasPunctuation: boolean;
  quality: "command" | "dictation" | "conversation";
  phrases: Array<{ phrase: string; boost: number }>;
};

type HeadlessRecognitionResult = {
  isFinal: boolean;
  alternatives: Array<{ transcript: string; confidence: number }>;
};

type HeadlessRecognitionStage =
  | "start"
  | "audiostart"
  | "soundstart"
  | "soundend"
  | "audioend"
  | "result"
  | "error"
  | "end";

export class HeadlessSpeech {
  private readonly emit: Emit;

  voices: Array<HeadlessVoice> = [
    {
      voiceURI: "English United States",
      name: "English United States",
      lang: "en_US",
      isLocal: true,
      isDefault: true,
    },
    {
      voiceURI: "Türkçe Türkiye",
      name: "Türkçe Türkiye",
      lang: "tr_TR",
      isLocal: true,
      isDefault: false,
    },
  ];

  readonly spoken: Array<HeadlessSpeechRequest> = [];

  current: HeadlessSpeechRequest | null = null;

  isPaused = false;

  readonly listened: Array<HeadlessRecognitionRequest> = [];

  listening: HeadlessRecognitionRequest | null = null;

  availability: Record<string, string> = {};

  constructor(emit: Emit) {
    this.emit = emit;
  }

  private progress(
    kind: SpeechProgressKind,
    charIndex = 0,
    charLength = 0,
  ): void {
    const { current } = this;
    if (current == null) return;
    if (kind === "end" || kind === "error") this.current = null;
    this.emit("sn.speech", "progress", {
      id: current.id,
      kind,
      charIndex,
      charLength,
    });
  }

  private end(error: string): void {
    if (error !== "") this.hear("error", error);
    this.hear("end");
  }

  setVoices(voices: Array<HeadlessVoice>): void {
    this.voices = voices;
    this.emit("sn.speech", "voicesChanged", undefined);
  }

  word(charIndex: number, charLength: number): void {
    this.progress("word", charIndex, charLength);
  }

  finish(): void {
    this.progress("end");
  }

  fail(): void {
    this.progress("error");
  }

  hear(stage: HeadlessRecognitionStage, error = ""): void {
    const { listening } = this;
    if (listening == null) return;
    if (stage === "end") this.listening = null;
    this.emit("sn.recognition", "update", {
      id: listening.id,
      stage,
      error,
      results: [],
    });
  }

  recognize(results: Array<HeadlessRecognitionResult>): void {
    const { listening } = this;
    if (listening == null) return;
    this.emit("sn.recognition", "update", {
      id: listening.id,
      stage: "result",
      error: "",
      results,
    });
  }

  speechStubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      voices: () => this.voices,
      speak: (request: HeadlessSpeechRequest) => {
        this.spoken.push(request);
        this.current = request;
        this.isPaused = false;
        setTimeout(() => {
          if (this.current === request) this.progress("start");
        }, 0);
      },
      stop: () => {
        this.current = null;
        this.isPaused = false;
      },
      pause: () => {
        if (this.current == null || this.isPaused) return;
        this.isPaused = true;
        setTimeout(() => {
          this.progress("pause");
        }, 0);
      },
      resume: () => {
        if (this.current == null || !this.isPaused) return;
        this.isPaused = false;
        setTimeout(() => {
          this.progress("resume");
        }, 0);
      },
    };
  }

  recognitionStubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      start: (request: HeadlessRecognitionRequest) => {
        this.listened.push(request);
        this.listening = request;
        setTimeout(() => {
          if (this.listening !== request) return;
          this.hear("start");
          this.hear("audiostart");
        }, 0);
      },
      stop: () => {
        setTimeout(() => {
          this.hear("audioend");
          this.end("");
        }, 0);
      },
      abort: () => {
        setTimeout(() => {
          this.end("aborted");
        }, 0);
      },
      available: async (langs: Array<string>) =>
        langs
          .map((lang) => this.availability[lang] ?? "unavailable")
          .find((status) => status !== "available") ?? "available",
      install: async (langs: Array<string>) => {
        for (const lang of langs) this.availability[lang] = "available";
        return true;
      },
      microphone: async () => "granted",
    };
  }
}
