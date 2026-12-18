import type { NvAlertDialog } from "./alert-dialog.ts";
import type { NvCombobox } from "./combobox.ts";
import type { NvDialog } from "./dialog.ts";
import type { NvLinkPreview } from "./link-preview.ts";
import type {
  NvMenu,
  NvMenuItem,
  NvMenuItemCheckbox,
  NvMenuItemRadio,
  NvSubmenu,
} from "./menu.ts";
import type { NvBarItem, NvNavigationBar } from "./navigation-bar.ts";
import type { NvPopover } from "./popover.ts";
import type { NvSelect } from "./select.ts";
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

type Item<Element> = {
  element: Element;
  properties: {
    checked: boolean;
    defaultchecked: boolean;
    disabled: boolean;
    keepopen: boolean;
    label: string;
    variant: "destructive";
  };
  events: { change: Event; select: Event };
};

export type Elements = {
  "nv-combobox": {
    element: NvCombobox;
    properties: {
      open: boolean;
      for: string;
      name: string;
      value: string;
      required: boolean;
    };
    events: {
      beforetoggle: ToggleEvent;
      toggle: ToggleEvent;
      input: Event;
      change: Event;
    };
  };
  "nv-select": {
    element: NvSelect;
    properties: {
      open: boolean;
      for: string;
      name: string;
      value: string;
      values: Array<string>;
      multiple: boolean;
      required: boolean;
      disabled: boolean;
    };
    events: {
      beforetoggle: ToggleEvent;
      toggle: ToggleEvent;
      input: Event;
      change: Event;
    };
  };
  "nv-menu": {
    element: NvMenu;
    properties: { open: boolean; for: string; context: boolean };
    events: { beforetoggle: ToggleEvent; toggle: ToggleEvent };
  };
  "nv-menuitem": Item<NvMenuItem>;
  "nv-menuitemcheckbox": Item<NvMenuItemCheckbox>;
  "nv-menuitemradio": Item<NvMenuItemRadio>;
  "nv-submenu": { element: NvSubmenu; properties: object; events: object };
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
  "nv-navigation-bar": {
    element: NvNavigationBar;
    properties: { heading: string; subheading: string; "back-hidden": boolean };
    events: { back: Event };
  };
  "nv-bar-item": {
    element: NvBarItem;
    properties: {
      slot: "leading" | "trailing";
      symbol: string;
      priority: "high" | "standard" | "low";
      disabled: boolean;
    };
    events: { click: MouseEvent };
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
