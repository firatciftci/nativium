import { NativeView, nodeIdOf } from "@nativium/core/internal/native";
import type { Overlay, Present, Presented } from "./overlay.ts";

const FALLBACK = 1000;

function open(overlay: Overlay): Presented {
  const { surface } = overlay;
  surface.dataset.nativiumSurface = overlay.name === "alert" ? "fit" : "fill";
  let isRequested = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let isDone = false;
  const views: Array<NativeView> = [];
  const finish = (): void => {
    if (isDone) return;
    isDone = true;
    if (timer != null) clearTimeout(timer);
    for (const view of views) view.destroy();
    delete surface.dataset.nativiumSurface;
    overlay.dismissed();
  };
  const view = new NativeView(
    overlay.name,
    { ...overlay.props(), surface: nodeIdOf(surface) },
    (type, detail) => {
      switch (type) {
        case "dismiss-request": {
          isRequested = true;
          isRequested = overlay.request(String(detail.reason ?? "outside"));
          return isRequested;
        }
        case "dismissed": {
          finish();
          return null;
        }
        default: {
          return overlay.event?.(type, detail) ?? null;
        }
      }
    },
  );
  views.push(view);
  return {
    update: () => {
      if (!isDone) view.update(overlay.props());
    },
    dismiss: () => {
      if (isDone || isRequested || timer != null) return;
      view.call("dismiss");
      timer = setTimeout(finish, FALLBACK);
    },
    destroy: () => {
      isDone = true;
      if (timer != null) clearTimeout(timer);
      view.destroy();
      delete surface.dataset.nativiumSurface;
    },
  };
}

export const present: Present = open;
