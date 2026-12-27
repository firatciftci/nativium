import type { NvAlertDialog } from "./alertdialog.ts";
import type { Placement } from "./anchored.ts";
import type { NvCombobox } from "./combobox.ts";
import type { ClosedBy, NvDialog } from "./dialog.ts";
import type { NvLinkPreview } from "./link-preview.ts";
import type {
  NvMenu,
  NvMenuItem,
  NvMenuItemCheckbox,
  NvMenuItemRadio,
  NvSubmenu,
} from "./menu.ts";
import type { NvBarItem, NvNavigationBar, Priority } from "./navigation-bar.ts";
import type { NvPopover } from "./popover.ts";
import type { NvSelect } from "./select.ts";
import type { NvSheet } from "./sheet.ts";
import type { NvTooltip } from "./tooltip.ts";

type DialogEvents = {
  beforetoggle: ToggleEvent;
  toggle: ToggleEvent;
  cancel: Event;
  close: Event;
};

type Numeric = number | `${number}`;

type Anchored<Element> = {
  element: Element;
  attributes: {
    open: boolean;
    htmlFor: string;
    placement: Placement;
    distance: Numeric;
    skidding: Numeric;
  };
  properties: object;
  events: { beforetoggle: ToggleEvent; toggle: ToggleEvent };
};

type Item<Element> = {
  element: Element;
  attributes: {
    disabled: boolean;
    keepOpen: boolean;
    label: string;
    destructive: boolean;
  };
  properties: object;
  events: { click: MouseEvent };
};

type CheckableItem<Element> = Item<Element> & {
  attributes: { checked: boolean };
  events: { change: Event };
};

type Dialog<Element> = {
  element: Element;
  attributes: { open: boolean; closedBy: ClosedBy };
  properties: { returnValue: string };
  events: DialogEvents;
};

type ChoiceEvents = {
  beforetoggle: ToggleEvent;
  toggle: ToggleEvent;
  input: Event;
  change: Event;
};

export type Elements = {
  "nv-combobox": {
    element: NvCombobox;
    attributes: {
      open: boolean;
      htmlFor: string;
      name: string;
      value: string;
      required: boolean;
    };
    properties: object;
    events: ChoiceEvents;
  };
  "nv-select": {
    element: NvSelect;
    attributes: {
      open: boolean;
      htmlFor: string;
      name: string;
      value: string;
      multiple: boolean;
      required: boolean;
      disabled: boolean;
    };
    properties: { values: Array<string> };
    events: ChoiceEvents;
  };
  "nv-menu": {
    element: NvMenu;
    attributes: { open: boolean; htmlFor: string; context: boolean };
    properties: object;
    events: { beforetoggle: ToggleEvent; toggle: ToggleEvent };
  };
  "nv-menuitem": Item<NvMenuItem>;
  "nv-menuitemcheckbox": CheckableItem<NvMenuItemCheckbox>;
  "nv-menuitemradio": CheckableItem<NvMenuItemRadio>;
  "nv-submenu": {
    element: NvSubmenu;
    attributes: object;
    properties: object;
    events: object;
  };
  "nv-popover": Anchored<NvPopover>;
  "nv-tooltip": Anchored<NvTooltip>;
  "nv-link-preview": Anchored<NvLinkPreview>;
  "nv-dialog": Dialog<NvDialog>;
  "nv-sheet": Dialog<NvSheet> & {
    attributes: {
      snapPoints: string;
      snapPoint: string;
      nonModal: boolean;
      backdropFrom: string;
    };
    events: { snap: Event };
  };
  "nv-alertdialog": Dialog<NvAlertDialog>;
  "nv-navigation-bar": {
    element: NvNavigationBar;
    attributes: { heading: string; subheading: string; backHidden: boolean };
    properties: object;
    events: { back: Event };
  };
  "nv-bar-item": {
    element: NvBarItem;
    attributes: {
      slot: "leading" | "trailing";
      symbol: string;
      priority: Priority;
      disabled: boolean;
    };
    properties: object;
    events: { click: MouseEvent };
  };
};

export type AttributeOf<Name extends string> = Name extends "htmlFor"
  ? "for"
  : Lowercase<Name>;

export type Handlers<Tag extends keyof Elements> = {
  [Type in keyof Elements[Tag]["events"] as `on${Type & string}`]?: (
    event: Elements[Tag]["events"][Type] & {
      currentTarget: Elements[Tag]["element"];
    },
  ) => void;
};

type Optional<Values> = {
  [Name in keyof Values]?: Values[Name] | null | undefined;
};

export type Properties<Tag extends keyof Elements> = Optional<
  Elements[Tag]["properties"] &
    Elements[Tag]["attributes"] & {
      [
        Name in keyof Elements[Tag]["attributes"] as AttributeOf<Name & string>
      ]: Elements[Tag]["attributes"][Name];
    }
>;
