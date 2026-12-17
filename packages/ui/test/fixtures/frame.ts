import { NativeElement } from "@nativium/ui/element";
import type { Frame } from "./frame.native.ts";
import frame from "./frame.native.ts";

export class NvFrame extends NativeElement<Frame> {
  static override readonly view = frame;
  static override readonly props = { content: null, anchor: null };

  declare content: HTMLElement | null;
  declare anchor: Element | null;
}

if (customElements.get("nv-frame") == null)
  customElements.define("nv-frame", NvFrame);

declare global {
  interface HTMLElementTagNameMap {
    "nv-frame": NvFrame;
  }
}
