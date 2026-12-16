import type { SNDocument, SNShadowRoot } from "#renderer";
import { document, retarget, SNElement } from "#renderer";
import Device from "#web/device.native";
import {
  consumeActivation,
  dispatch,
  DOMException,
  Event,
  EventTarget,
  missingArguments,
  trust,
  userActivation,
  withEventHandlers,
} from "#web/events";
import { idl } from "#web/idl";

const TOKEN = Symbol("PictureInPictureWindow");

export type Presenter = {
  element: SNElement;
  present: (isActive: boolean) => void;
};

type Request = {
  presenter: Presenter;
  resolve: (window: PictureInPictureWindow) => void;
  reject: (error: unknown) => void;
};

const sizes = new WeakMap<
  PictureInPictureWindow,
  { width: number; height: number }
>();
const state: {
  current: Presenter | null;
  window: PictureInPictureWindow | null;
  pending: Request | null;
  exits: Array<() => void>;
  isEnabled: boolean | null;
} = { current: null, window: null, pending: null, exits: [], isEnabled: null };

export class PictureInPictureWindow extends EventTarget {
  constructor(token?: symbol) {
    if (token !== TOKEN) throw new TypeError("Illegal constructor");
    super();
    sizes.set(this, { width: 0, height: 0 });
  }

  get width(): number {
    return sizeOf(this).width;
  }

  get height(): number {
    return sizeOf(this).height;
  }
}
idl(PictureInPictureWindow);
withEventHandlers(PictureInPictureWindow, ["resize"]);

function sizeOf(window: PictureInPictureWindow): {
  width: number;
  height: number;
} {
  const found = sizes.get(window);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

const windows = new WeakMap<PictureInPictureEvent, PictureInPictureWindow>();

export class PictureInPictureEvent extends Event {
  constructor(type: unknown, init: unknown) {
    if (arguments.length < 2)
      throw missingArguments("PictureInPictureEvent", 2, arguments.length);
    const window = (init as { pictureInPictureWindow?: unknown } | null)
      ?.pictureInPictureWindow;
    if (typeof init !== "object" || init == null || window === undefined)
      throw new TypeError(
        "Failed to construct 'PictureInPictureEvent': Failed to read the 'pictureInPictureWindow' property from 'PictureInPictureEventInit': Required member is undefined.",
      );
    if (!(window instanceof PictureInPictureWindow))
      throw new TypeError(
        "Failed to construct 'PictureInPictureEvent': Failed to read the 'pictureInPictureWindow' property from 'PictureInPictureEventInit': Failed to convert value to 'PictureInPictureWindow'.",
      );
    super(String(type), init);
    windows.set(this, window);
  }

  get pictureInPictureWindow(): PictureInPictureWindow {
    const found = windows.get(this);
    if (found == null) throw new TypeError("Illegal invocation");
    return found;
  }
}
idl(PictureInPictureEvent);

function fire(
  element: SNElement,
  type: string,
  window: PictureInPictureWindow,
): void {
  const event = new PictureInPictureEvent(type, {
    bubbles: true,
    pictureInPictureWindow: window,
  });
  trust(event);
  dispatch(element, event);
}

export function isPictureInPictureEnabled(): boolean {
  state.isEnabled ??= !Device.supported || Device.pictureInPicture();
  return state.isEnabled;
}

function failure(message: string): DOMException {
  return new DOMException(
    `Failed to execute 'requestPictureInPicture' on 'HTMLVideoElement': ${message}`,
    "InvalidStateError",
  );
}

export function checkAllowed(
  element: SNElement,
  readyState: number,
  hasVideo: boolean,
): void {
  if (readyState === 0)
    throw failure("Metadata for the video element are not loaded yet.");
  if (!hasVideo) throw failure("The video element has no video track.");
  if (element.hasAttribute("disablepictureinpicture"))
    throw failure('"disablePictureInPicture" attribute is present.');
  if (!isPictureInPictureEnabled())
    throw new DOMException(
      "Failed to execute 'requestPictureInPicture' on 'HTMLVideoElement': Picture-in-Picture is not available.",
      "NotSupportedError",
    );
  if (state.current != null) return;
  if (!userActivation.isActive)
    throw new DOMException(
      "Failed to execute 'requestPictureInPicture' on 'HTMLVideoElement': Must be handling a user gesture if there isn't already an element in Picture-in-Picture.",
      "NotAllowedError",
    );
  consumeActivation();
}

export async function requestPictureInPicture(
  presenter: Presenter,
): Promise<PictureInPictureWindow> {
  if (state.current === presenter && state.window != null) return state.window;
  return new Promise((resolve, reject) => {
    state.pending?.reject(
      new DOMException(
        "Picture-in-Picture request was replaced.",
        "AbortError",
      ),
    );
    state.pending = { presenter, resolve, reject };
    presenter.present(true);
  });
}

function leave(presenter: Presenter): void {
  const { window } = state;
  state.current = null;
  state.window = null;
  if (window != null) {
    sizeOf(window).width = 0;
    sizeOf(window).height = 0;
    fire(presenter.element, "leavepictureinpicture", window);
  }
  for (const resolve of state.exits.splice(0)) resolve();
}

export function pictureInPictureChanged(
  presenter: Presenter,
  isActive: boolean,
  width: number,
  height: number,
): void {
  if (!isActive) {
    if (state.pending?.presenter === presenter) {
      const { reject } = state.pending;
      state.pending = null;
      reject(
        new DOMException(
          "Failed to execute 'requestPictureInPicture' on 'HTMLVideoElement': Picture-in-Picture is not available.",
          "NotSupportedError",
        ),
      );
    }
    if (state.current === presenter) leave(presenter);
    return;
  }
  if (state.current === presenter && state.window != null) {
    const size = sizeOf(state.window);
    if (size.width === width && size.height === height) return;
    size.width = width;
    size.height = height;
    const event = new Event("resize");
    trust(event);
    dispatch(state.window, event);
    return;
  }
  const previous = state.current;
  if (previous != null) {
    previous.present(false);
    leave(previous);
  }
  const window = new PictureInPictureWindow(TOKEN);
  sizeOf(window).width = width;
  sizeOf(window).height = height;
  state.current = presenter;
  state.window = window;
  fire(presenter.element, "enterpictureinpicture", window);
  if (state.pending?.presenter !== presenter) return;
  const { resolve } = state.pending;
  state.pending = null;
  resolve(window);
}

export function exitPictureInPictureOf(presenter: Presenter): void {
  if (state.pending?.presenter === presenter) {
    state.pending.reject(
      new DOMException(
        "Failed to execute 'requestPictureInPicture' on 'HTMLVideoElement': Picture-in-Picture is not available.",
        "InvalidStateError",
      ),
    );
    state.pending = null;
  }
  if (state.current !== presenter) return;
  presenter.present(false);
  leave(presenter);
}

export async function exitPictureInPicture(self: SNDocument): Promise<void> {
  const { current } = state;
  if (current == null || self !== document)
    throw new DOMException(
      "Failed to execute 'exitPictureInPicture' on 'Document': There is no Picture-in-Picture element in this document.",
      "InvalidStateError",
    );
  return new Promise((resolve) => {
    state.exits.push(resolve);
    current.present(false);
  });
}

export function pictureInPictureElementFor(
  self: SNDocument | SNShadowRoot,
): SNElement | null {
  const element = state.current?.element;
  if (element?.ownerDocument !== document) return null;
  const target = retarget(element, self);
  if (!(target instanceof SNElement)) return null;
  return self === document || target.getRootNode() === self ? target : null;
}
