import type { Int } from "@nativium/core/native";
import { defineModule } from "@nativium/core/native";
import type { Session } from "./kitchen.native.ts";

export interface Shelf {
  sessions: Array<Session>;
}

/** Holds sessions that another spec declares. */
export interface Deck {
  hold(session: Session): Int;
  shelf(): Shelf;
  first(): Promise<Session | null>;
}

export default defineModule<Deck>("Deck", {
  ios: "DeckModule",
  android: "DeckModule",
});
