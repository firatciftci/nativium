import { NativeElement } from "@nativium/ui/element";
import type { Probe } from "./probe.native.ts";
import probe from "./probe.native.ts";

export class NvProbe extends NativeElement<Probe> {
  static override readonly view = probe;
  static override readonly props = {
    value: 0,
    max: 10,
    label: "",
    disabled: false,
  };

  declare value: number;
  declare max: number;
  declare label: string;
  declare disabled: boolean;

  reset(): void {
    this.methods?.reset();
  }

  protected override skeleton(root: ShadowRoot): void {
    const input = document.createElement("input");
    input.type = "range";
    input.part.add("track");
    root.append(input);
  }
}

if (customElements.get("nv-probe") == null)
  customElements.define("nv-probe", NvProbe);

declare global {
  interface HTMLElementTagNameMap {
    "nv-probe": NvProbe;
  }
}
