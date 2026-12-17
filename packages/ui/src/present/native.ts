import type { PresentedView } from "@nativium/core/internal/native";
import type { ViewProps } from "@nativium/core/native";
import { mountView, trackView } from "@nativium/core/internal/native";
import type { NvDialog } from "./dialog.native.ts";
import type { AttachMenu, Overlay, Present, Presented } from "./overlay.ts";
import type { NvPopover } from "./popover.native.ts";
import DialogView from "./dialog.native.ts";
import { attachMenu as attach } from "./menu.ts";
import PopoverView from "./popover.native.ts";

const FALLBACK = 1000;

function isBase(element: Element): boolean {
  return getComputedStyle(element).appearance === "base";
}

type Mounted = {
  methods: { dismiss: () => void; userDismiss: (reason: string) => boolean };
  update: () => void;
  close: () => void;
};

type Handlers = {
  ondismissrequest: (detail: { reason: string }) => boolean;
  ondismissed: () => void;
};

function mount(overlay: Overlay, handlers: Handlers): Mounted | null {
  if (overlay.name === "popover") {
    const props = (): ViewProps<NvPopover> => {
      const each = overlay.props();
      return {
        content: overlay.surface,
        anchor: each.anchor ?? null,
        side: each.side ?? "bottom",
        align: each.align ?? "center",
        sideOffset: each.sideOffset ?? 0,
        alignOffset: each.alignOffset ?? 0,
        haptic: each.haptic === true,
        ...handlers,
      };
    };
    const view = mountView(PopoverView, overlay.host, props());
    return view == null
      ? null
      : { ...view, update: () => view.update(props()) };
  }
  const props = (): ViewProps<NvDialog> => {
    const each = overlay.props();
    return {
      kind: overlay.name,
      content: overlay.surface,
      detents: each.detents ?? [],
      selected: each.selected ?? -1,
      fade: each.fade ?? 0,
      grabber: each.grabber === true,
      modal: each.modal !== false,
      dismissible: each.dismissible !== false,
      backdrop: each.backdrop ?? [],
      ondetent: (detail: { index: number }) => overlay.detent?.(detail.index),
      ...handlers,
    };
  };
  const view = mountView(DialogView, overlay.host, props());
  return view == null ? null : { ...view, update: () => view.update(props()) };
}

function open(overlay: Overlay): Presented | null {
  if (isBase(overlay.host)) return null;
  const { surface } = overlay;
  surface.dataset.nativiumSurface =
    overlay.name === "alert" || overlay.name === "popover" ? "fit" : "fill";
  let isRequested = false;
  let isOpen = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let view: Mounted | null = null;
  let untrack: (() => void) | null = null;
  const close = (): void => {
    isOpen = false;
    if (timer != null) clearTimeout(timer);
    untrack?.();
    view?.close();
    view = null;
    delete surface.dataset.nativiumSurface;
  };
  const finish = (): void => {
    if (!isOpen) return;
    close();
    overlay.dismissed();
  };
  view = mount(overlay, {
    ondismissrequest: ({ reason }) => {
      isRequested = true;
      isRequested = overlay.request(reason);
      return isRequested;
    },
    ondismissed: finish,
  });
  if (view == null) {
    delete surface.dataset.nativiumSurface;
    return null;
  }
  const tracked: PresentedView = {
    name: overlay.name,
    surface,
    anchor: overlay.props().anchor ?? null,
    mode: null,
    isOpen: () => isOpen,
    userDismiss: (reason) => view?.methods.userDismiss(reason) ?? false,
  };
  untrack = trackView(tracked);
  return {
    update: () => {
      if (isOpen) view?.update();
    },
    dismiss: () => {
      if (!isOpen || isRequested || timer != null) return;
      view?.methods.dismiss();
      timer = setTimeout(finish, FALLBACK);
    },
    destroy: close,
  };
}

export const present: Present = open;

export const attachMenu: AttachMenu = (host) =>
  isBase(host.root) ? null : attach(host);
