import type { NvAlertDialog } from "./alert-dialog.ts";
import type { NvDialog } from "./dialog.ts";
import type { NvSheet } from "./sheet.ts";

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
  "nv-sheet": {
    element: NvSheet;
    properties: {
      open: boolean;
      closedby: ClosedBy;
      returnValue: string;
      "snap-points": string;
      "snap-point": string;
      modal: "true" | "false";
      "backdrop-from": number;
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
