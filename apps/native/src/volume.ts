import { NativeElement } from "@nativium/ui/element";
import type { Slider } from "./slider.native.ts";
import slider from "./slider.native.ts";

export class NativeVolume extends NativeElement<Slider> {
  static override readonly view = slider;
  static override readonly props = {
    value: 0,
    min: 0,
    max: 100,
    step: 1,
    label: "",
  };

  #input: HTMLInputElement | null = null;
  declare value: number;
  declare min: number;
  declare max: number;
  declare step: number;
  declare label: string;

  reset(): void {
    if (this.methods == null) this.emit("change", { value: this.min });
    else this.methods.reset();
  }

  protected override skeleton(root: ShadowRoot): void {
    const input = document.createElement("input");
    input.type = "range";
    input.part.add("track");
    input.style.width = "100%";
    input.style.margin = "0";
    input.addEventListener("input", () => {
      this.emit("change", { value: input.valueAsNumber });
    });
    this.#input = input;
    root.append(input);
  }

  protected override updated(): void {
    const input = this.#input;
    if (input == null) return;
    input.min = String(this.min);
    input.max = String(this.max);
    input.step = String(this.step);
    input.value = String(this.value);
    input.ariaLabel = this.label;
  }
}

if (customElements.get("native-volume") == null)
  customElements.define("native-volume", NativeVolume);

declare global {
  interface HTMLElementTagNameMap {
    "native-volume": NativeVolume;
  }
}
