import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface LaunchFile {
  path: string;
  name: string;
  type: string;
}

export interface LaunchRecord {
  url: string;
  isShare: boolean;
  isLink: boolean;
  title: string;
  text: string;
  files: Array<LaunchFile>;
  target: string;
}

export interface LaunchHost {
  take(): Promise<Array<LaunchRecord>>;
  focused: Event<LaunchRecord>;
}

export default defineModule<LaunchHost>("sn.launch", {});
