export type Overlay = {
  readonly name: "dialog" | "alert" | "sheet" | "popover";
  readonly surface: HTMLElement;
  props: () => Record<string, unknown>;
  request: (reason: string) => boolean;
  dismissed: () => void;
  event?: (type: string, detail: Record<string, unknown>) => unknown;
};

export type Presented = {
  update: () => void;
  dismiss: () => void;
  destroy: () => void;
};

export type Present = (overlay: Overlay) => Presented | null;
