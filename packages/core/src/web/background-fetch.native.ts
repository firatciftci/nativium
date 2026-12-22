import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface BackgroundFetchDownload {
  url: string;
  method: string;
  headers: Array<Array<string>>;
  body: ArrayBuffer | null;
}

export interface BackgroundFetchJob {
  key: string;
  title: string;
  icon: string;
  downloadTotal: number;
  requests: Array<BackgroundFetchDownload>;
}

export interface BackgroundFetchOutcome {
  status: number;
  url: string;
  headers: Array<Array<string>>;
  error: string;
}

export interface BackgroundFetchState {
  key: string;
  downloaded: number;
  uploaded: number;
  isFinished: boolean;
  failure: string;
  outcomes: Array<BackgroundFetchOutcome>;
}

export interface BackgroundFetchHost {
  start(job: BackgroundFetchJob): Promise<void>;
  abort(key: string): void;
  states(): Promise<Array<BackgroundFetchState>>;
  body(key: string, index: number): Promise<ArrayBuffer>;
  update(key: string, title: string, icon: string): void;
  discard(key: string): void;
  progressed: Event<BackgroundFetchState>;
  clicked: Event<string>;
}

export default defineModule<BackgroundFetchHost>("sn.backgroundFetch", {});
