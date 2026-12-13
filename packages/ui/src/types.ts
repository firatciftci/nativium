import type { NvAlertDialog } from "./alert-dialog.ts";
import type { NvDialog } from "./dialog.ts";
import type { NvLinkPreview } from "./link-preview.ts";
import type { NvPopover } from "./popover.ts";
import type { NvSheet } from "./sheet.ts";
import type { NvTooltip } from "./tooltip.ts";

type ClosedBy = "any" | "closerequest" | "none";

type DialogEvents = {
  beforetoggle: ToggleEvent;
  toggle: ToggleEvent;
  cancel: Event;
  close: Event;
};

type Numeric = number | `${number}`;

type Placement =
  | "top"
  | "top-start"
  | "top-end"
  | "bottom"
  | "bottom-start"
  | "bottom-end"
  | "left"
  | "left-start"
  | "left-end"
  | "right"
  | "right-start"
  | "right-end";

type Anchored<Element> = {
  element: Element;
  properties: {
    open: boolean;
    for: string;
    placement: Placement;
    distance: Numeric;
    skidding: Numeric;
    arrow: boolean;
  };
  events: { beforetoggle: ToggleEvent; toggle: ToggleEvent };
};

export type Elements = {
  "nv-popover": Anchored<NvPopover>;
  "nv-tooltip": Anchored<NvTooltip>;
  "nv-link-preview": Anchored<NvLinkPreview>;
  "nv-dialog": {
    element: NvDialog;
    properties: { open: boolean; closedby: ClosedBy; returnValue: string };
    events: DialogEvents;
  };
  "nv-sheet": {
    element: NvSheet;
    properties: {
      open: boolean;
      closedby: ClosedBy;
      returnValue: string;
      "snap-points": string;
      "snap-point": string;
      modal: "true" | "false";
      "backdrop-from": Numeric;
    };
    events: DialogEvents & { snap: Event };
  };
  "nv-alert-dialog": {
    element: NvAlertDialog;
    properties: { open: boolean; closedby: ClosedBy; returnValue: string };
    events: DialogEvents;
  };
};

export type Handlers<Tag extends keyof Elements> = {
  [Type in keyof Elements[Tag]["events"] as `on${Type & string}`]?: (
    event: Elements[Tag]["events"][Type] & {
      currentTarget: Elements[Tag]["element"];
    },
  ) => void;
};

export type Properties<Tag extends keyof Elements> = Partial<
  Elements[Tag]["properties"]
>;
