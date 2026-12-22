import { defineHostModule as defineModule } from "#native/module";

export type CrashReason = "" | "oom" | "unresponsive";

export interface CrashRecord {
  reason: CrashReason;
  visible: boolean;
  url: string;
  data: string;
  time: number;
  trace: string;
}

export interface CrashReportsHost {
  remember(url: string, data: string): void;
  takeCrashes(): Promise<Array<CrashRecord>>;
}

export default defineModule<CrashReportsHost>("sn.crashReports", {});
