import { NvAnchored } from "./anchored.ts";
import { define } from "./element.ts";

export class NvTooltip extends NvAnchored {
  protected override readonly kind = "tooltip";
}

define("nv-tooltip", NvTooltip);

declare global {
  interface HTMLElementTagNameMap {
    "nv-tooltip": NvTooltip;
  }
}
