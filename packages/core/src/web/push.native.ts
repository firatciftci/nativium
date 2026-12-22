import type { Event } from "#native/types";
import { defineHostModule as defineModule } from "#native/module";

export interface PushDelivery {
  id: string;
  subscription: string;
  payload: string;
}

export interface PushHost {
  register(): Promise<string>;
  unregister(): Promise<void>;
  finish(id: string): void;
  received: Event<PushDelivery>;
}

export default defineModule<PushHost>("sn.push", {});
