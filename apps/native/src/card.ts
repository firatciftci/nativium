import { NativeElement } from "@nativium/ui/element";
import type { Card } from "./card.native.ts";
import card from "./card.native.ts";

export class NativeCard extends NativeElement<Card> {
  static override readonly view = card;
  static override readonly props = { content: null };

  declare content: HTMLElement | null;
}

if (customElements.get("native-card") == null)
  customElements.define("native-card", NativeCard);

declare global {
  interface HTMLElementTagNameMap {
    "native-card": NativeCard;
  }
}
