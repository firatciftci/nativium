import { defineModule } from "@nativium/core/native";

/** The user's contacts. */
export interface Contacts {
  /**
  How many contacts the address book holds.
  @requires contacts
  */
  count(): Promise<number>;
}

export default defineModule<Contacts>("Contacts", {
  permissions: { contacts: "Find friends who already use the app" },
});
