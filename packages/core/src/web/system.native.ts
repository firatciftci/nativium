import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface SystemVersion {
  os?: string;
  browser?: string;
  model: string;
}

export interface SystemHost {
  version(): SystemVersion;
  isOnline(): boolean;
  scale(): number;
  wasDiscarded(): boolean;
  online: Event<boolean>;
  languages: Event<Array<string>>;
  scaled: Event<number>;
}

export default defineModule<SystemHost>("sn.system", {});
