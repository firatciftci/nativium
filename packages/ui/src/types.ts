import type { NvAlertDialog } from "./alert-dialog.ts";
import type { NvDialog } from "./dialog.ts";

type ClosedBy = "any" | "closerequest" | "none";

type DialogEvents = {
  beforetoggle: ToggleEvent;
  toggle: ToggleEvent;
  cancel: Event;
  close: Event;
};

export type Elements = {
  "nv-dialog": {
    element: NvDialog;
    properties: { open: boolean; closedby: ClosedBy; returnValue: string };
    events: DialogEvents;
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
