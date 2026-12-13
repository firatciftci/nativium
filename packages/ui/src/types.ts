import type { NvDialog } from "./dialog.ts";

type DialogEvents = {
  beforetoggle: ToggleEvent;
  toggle: ToggleEvent;
  cancel: Event;
  close: Event;
};

export type Elements = {
  "nv-dialog": {
    element: NvDialog;
    properties: {
      open: boolean;
      closedby: "any" | "closerequest" | "none";
      returnValue: string;
    };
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
