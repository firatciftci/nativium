import { defineHostModule as defineModule } from "#native/module";

export interface AuthHost {
  start(url: string, callback: string): Promise<string>;
  cancel(): void;
  scheme(): string;
}

export default defineModule<AuthHost>("sn.auth", {});
