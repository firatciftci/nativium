import type { SNDocument } from "#renderer";
import type { EventTarget } from "#web/events";
import { document, flush, frameRootOf, nativeHost } from "#renderer";
import { dispatch, Event, trust } from "#web/events";
import { childFrames } from "./frame.ts";
import { windowTarget } from "./window-target.ts";

const WHOLE_VIEWPORT = 0xff_ff_ff_ff;

const frameWindows = new WeakMap<SNDocument, () => EventTarget | null>();
const pending = new WeakSet<SNDocument>();

export function registerFrameWindow(
  owner: SNDocument,
  window: () => EventTarget | null,
): void {
  frameWindows.set(owner, window);
}

function windowOf(owner: SNDocument): EventTarget | null {
  return owner === document
    ? windowTarget
    : (frameWindows.get(owner)?.() ?? null);
}

function windowsIn(owner: SNDocument, out: Array<EventTarget>): void {
  const window = windowOf(owner);
  if (window == null) return;
  out.push(window);
  for (const element of childFrames(owner)) {
    const inner: unknown = Reflect.get(element, "contentDocument");
    if (inner != null) windowsIn(inner as SNDocument, out);
  }
}

function fire(windows: Array<EventTarget>, type: string): void {
  for (const window of windows) {
    const event = new Event(type);
    trust(event);
    dispatch(window, event);
  }
}

const media = { refresh: (): void => {} };
const state = { isBusy: false };

export function onPrintMedia(refresh: () => void): void {
  media.refresh = refresh;
}

export function printDocument(owner: SNDocument): void {
  if (Reflect.get(owner, "readyState") !== "complete") {
    if (pending.has(owner)) return;
    pending.add(owner);
    windowOf(owner)?.addEventListener(
      "load",
      () => {
        pending.delete(owner);
        printDocument(owner);
      },
      { once: true },
    );
    return;
  }
  if (state.isBusy) return;
  state.isBusy = true;
  setTimeout(() => {
    const windows: Array<EventTarget> = [];
    windowsIn(owner, windows);
    fire(windows, "beforeprint");
    queueMicrotask(() => {
      flush();
      const host = nativeHost();
      host?.beginPrint?.(
        owner === document
          ? WHOLE_VIEWPORT
          : (frameRootOf(owner) ?? WHOLE_VIEWPORT),
      );
      media.refresh();
      queueMicrotask(() => {
        flush();
        host?.endPrint?.();
        media.refresh();
        state.isBusy = false;
        fire(windows, "afterprint");
      });
    });
  }, 0);
}
