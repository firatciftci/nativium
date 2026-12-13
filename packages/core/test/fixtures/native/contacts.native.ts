import { defineModule } from "@nativium/core/native";

export interface Contacts {
  /** @requires contacts */
  count(): Promise<number>;
}

export default defineModule<Contacts>("Contacts", {
  permissions: { contacts: "Find friends who already use the app" },
});
