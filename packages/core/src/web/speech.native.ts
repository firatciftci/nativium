import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface SpeechVoice {
  voiceURI: string;
  name: string;
  lang: string;
  isLocal: boolean;
  isDefault: boolean;
}

export interface SpeechRequest {
  id: number;
  text: string;
  lang: string;
  voiceURI: string;
  volume: number;
  rate: number;
  pitch: number;
}

export type SpeechProgressKind =
  | "start"
  | "end"
  | "error"
  | "word"
  | "sentence"
  | "pause"
  | "resume";

export interface SpeechProgress {
  id: number;
  kind: SpeechProgressKind;
  charIndex: number;
  charLength: number;
}

export interface SpeechHost {
  voices(): Array<SpeechVoice>;
  speak(request: SpeechRequest): void;
  stop(): void;
  pause(): void;
  resume(): void;
  voicesChanged: Event<void>;
  progress: Event<SpeechProgress>;
}

export default defineModule<SpeechHost>("sn.speech", {});
