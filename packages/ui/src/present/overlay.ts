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

export type MenuHost = {
  readonly anchor: HTMLElement;
  readonly mode: "dropdown" | "context" | "select";
  readonly isChecked?: (item: HTMLElement) => boolean;
  readonly root: HTMLElement;
  select: (item: HTMLElement) => boolean;
  opened: () => void;
  closed: () => void;
};

export type MenuView = {
  show: () => void;
  hide: () => void;
  destroy: () => void;
};

export type AttachMenu = (host: MenuHost) => MenuView | null;
