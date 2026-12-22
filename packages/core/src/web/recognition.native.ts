import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export type RecognitionQuality = "command" | "dictation" | "conversation";

export type RecognitionAvailability =
  | "unavailable"
  | "downloadable"
  | "downloading"
  | "available";

export type MicrophoneState = "granted" | "denied" | "prompt";

export interface RecognitionPhrase {
  phrase: string;
  boost: number;
}

export interface RecognitionRequest {
  id: number;
  lang: string;
  isContinuous: boolean;
  hasInterimResults: boolean;
  maxAlternatives: number;
  isLocal: boolean;
  hasPunctuation: boolean;
  quality: RecognitionQuality;
  phrases: Array<RecognitionPhrase>;
}

export interface RecognitionAlternative {
  transcript: string;
  confidence: number;
}

export interface RecognitionResult {
  isFinal: boolean;
  alternatives: Array<RecognitionAlternative>;
}

export type RecognitionStage =
  | "start"
  | "audiostart"
  | "soundstart"
  | "soundend"
  | "audioend"
  | "result"
  | "error"
  | "end";

export interface RecognitionUpdate {
  id: number;
  stage: RecognitionStage;
  error: string;
  results: Array<RecognitionResult>;
}

export interface RecognitionHost {
  start(request: RecognitionRequest): void;
  stop(id: number): void;
  abort(id: number): void;
  available(
    langs: Array<string>,
    quality: RecognitionQuality,
  ): Promise<RecognitionAvailability>;
  install(langs: Array<string>, quality: RecognitionQuality): Promise<boolean>;
  microphone(isAsking: boolean): Promise<MicrophoneState>;
  update: Event<RecognitionUpdate>;
}

export default defineModule<RecognitionHost>("sn.recognition", {});
