import type { ClosedBy } from "./dialog.ts";
import type { Overlay } from "./present/overlay.ts";
import { NvDialog } from "./dialog.ts";
import { define } from "./element.ts";

export class NvAlertDialog extends NvDialog {
  protected override readonly kind: Overlay["name"] = "alert";
  protected override defaultClosedBy(): ClosedBy {
    return "closerequest";
  }
}

define("nv-alert-dialog", NvAlertDialog);

declare global {
  interface HTMLElementTagNameMap {
    "nv-alert-dialog": NvAlertDialog;
  }
}
