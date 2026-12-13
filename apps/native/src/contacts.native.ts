import { defineModule } from "@nativium/svelte/native";

/** The address book. */
export interface Contacts {
  /**
  Counts the people in the address book.
  @requires contacts
  */
  count(): Promise<number>;
}

export default defineModule<Contacts>("Contacts", {
  permissions: { contacts: "Count the people in your address book" },
  web: async () => import("./contacts.web.ts"),
});
