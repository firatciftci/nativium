import { NvAnchored } from "./anchored.ts";
import { define } from "./element.ts";

export class NvPopover extends NvAnchored {
  protected override readonly kind = "popover";
}

define("nv-popover", NvPopover);

declare global {
  interface HTMLElementTagNameMap {
    "nv-popover": NvPopover;
  }
}
