export type OverlayProps = {
  detents?: Array<{ height?: number; fraction?: number }>;
  selected?: number;
  fade?: number;
  grabber?: boolean;
  modal?: boolean;
  dismissible?: boolean;
  backdrop?: Array<number>;
  anchor?: Element | null;
  side?: string;
  align?: string;
  sideOffset?: number;
  alignOffset?: number;
  haptic?: boolean;
};

export type Overlay = {
  readonly name: "dialog" | "alert" | "sheet" | "popover";
  readonly host: HTMLElement;
  readonly surface: HTMLElement;
  props: () => OverlayProps;
  request: (reason: string) => boolean;
  dismissed: () => void;
  detent?: (index: number) => void;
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
