import { defineModule } from "@nativium/core/native";

export interface Agenda {
  /** @requires contacts */
  people(): Promise<number>;
  /** @requires calendar */
  events(): Promise<number>;
}

export default defineModule<Agenda>("Agenda", {
  permissions: {
    contacts: "Invite people from your address book",
    calendar: "Show your events",
  },
});
