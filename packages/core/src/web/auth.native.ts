import { defineModule } from "#native/module";

export interface AuthHost {
  start(url: string, callback: string): Promise<string>;
  cancel(): void;
}

export default defineModule<AuthHost>("sn.auth", {});
