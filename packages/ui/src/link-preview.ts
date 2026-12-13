import { NvAnchored } from "./anchored.ts";
import { define } from "./element.ts";

export class NvLinkPreview extends NvAnchored {
  protected override readonly kind = "link-preview";
}

define("nv-link-preview", NvLinkPreview);

declare global {
  interface HTMLElementTagNameMap {
    "nv-link-preview": NvLinkPreview;
  }
}
