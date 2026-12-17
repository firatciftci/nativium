import { NativeElement } from "@nativium/ui/element";
import type { Action } from "./action.native.ts";
import action from "./action.native.ts";

export class NativeAction extends NativeElement<Action> {
  static override readonly view = action;
  static override readonly props = { text: "" };

  #button: HTMLButtonElement | null = null;
  declare text: string;

  protected override skeleton(root: ShadowRoot): void {
    const button = document.createElement("button");
    button.part.add("button");
    button.addEventListener("click", () => {
      this.emit("press", undefined);
    });
    this.#button = button;
    root.append(button);
  }

  protected override updated(): void {
    if (this.#button != null) this.#button.textContent = this.text;
  }
}

if (customElements.get("native-action") == null)
  customElements.define("native-action", NativeAction);

declare global {
  interface HTMLElementTagNameMap {
    "native-action": NativeAction;
  }
}
