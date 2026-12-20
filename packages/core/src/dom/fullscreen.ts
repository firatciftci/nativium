import {
  document,
  inNextFrame,
  isConnectedNode,
  ownerOf,
  retarget,
  SNDocument,
  SNElement,
} from "#renderer";
import Device from "#web/device.native";
import {
  consumeActivation,
  dispatch,
  Event,
  trust,
  userActivation,
} from "#web/events";
import {
  enterTopLayer,
  fullscreenHooks,
  isPopoverShowing,
  leaveTopLayer,
} from "./dialog.ts";

const HTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";
const MATH = "http://www.w3.org/1998/Math/MathML";
const NAVIGATION_UI = new Set(["auto", "hide", "show"]);

const stack: Array<SNElement> = [];
export const fullscreenExits = { left: (_element: SNElement): void => {} };
const state = { isImmersive: false, isInstalled: false };

function fire(element: SNElement, type: string): void {
  inNextFrame(() => {
    const event = new Event(type, { bubbles: true, composed: true });
    trust(event);
    dispatch(isConnectedNode(element) ? element : document, event);
  });
}

function immerse(isActive: boolean, hasNavigation: boolean): void {
  if (state.isImmersive === isActive) return;
  state.isImmersive = isActive;
  if (Device.supported) Device.fullscreen(isActive, hasNavigation);
}

function isKind({ namespaceURI, localName }: SNElement): boolean {
  if (namespaceURI === HTML) return localName !== "dialog";
  return (
    (namespaceURI === SVG && localName === "svg") ||
    (namespaceURI === MATH && localName === "math")
  );
}

function isReady(element: SNElement): boolean {
  return (
    isKind(element) &&
    isConnectedNode(element) &&
    ownerOf(element) === document &&
    !isPopoverShowing(element)
  );
}

function navigationUI(options: unknown): string {
  if (options == null) return "auto";
  if (typeof options !== "object")
    throw new TypeError(
      "Failed to execute 'requestFullscreen' on 'Element': The provided value is not of type 'FullscreenOptions'.",
    );
  const value: unknown = Reflect.get(options, "navigationUI");
  const name = value === undefined ? "auto" : String(value);
  if (!NAVIGATION_UI.has(name))
    throw new TypeError(
      `Failed to execute 'requestFullscreen' on 'Element': Failed to read the 'navigationUI' property from 'FullscreenOptions': The provided value '${name}' is not a valid enum value of type FullscreenNavigationUI.`,
    );
  return name;
}

function unfullscreen(element: SNElement): void {
  const index = stack.indexOf(element);
  if (index === -1) return;
  stack.splice(index, 1);
  leaveTopLayer(element);
  fullscreenExits.left(element);
}

function didPush(element: SNElement): boolean {
  if (stack.at(-1) === element) return false;
  unfullscreen(element);
  stack.push(element);
  enterTopLayer(element);
  return true;
}

function fullyExit(): void {
  const top = stack.at(-1);
  if (top == null) return;
  immerse(false, false);
  for (const element of stack.toReversed()) unfullscreen(element);
  fire(top, "fullscreenchange");
}

function exitOne(): void {
  const top = stack.at(-1);
  if (top == null) return;
  if (stack.length === 1) {
    fullyExit();
    return;
  }
  unfullscreen(top);
  fire(top, "fullscreenchange");
}

async function request(element: SNElement, options: unknown): Promise<void> {
  const ui = navigationUI(options);
  let error: string | null = null;
  if (!isReady(element)) error = "Fullscreen request denied";
  else if (!userActivation.isActive) error = "Permissions check failed";
  else {
    consumeActivation();
    immerse(true, ui === "show");
  }
  return new Promise((resolve, reject) => {
    inNextFrame(() => {
      if (error == null && !isReady(element))
        error = "Fullscreen request denied";
      if (error != null) {
        if (stack.length === 0) immerse(false, false);
        fire(element, "fullscreenerror");
        reject(new TypeError(error));
        return;
      }
      if (didPush(element)) fire(element, "fullscreenchange");
      resolve();
    });
  });
}

async function exit(): Promise<void> {
  if (stack.length === 0) throw new TypeError("Document not active");
  if (stack.length === 1) immerse(false, false);
  return new Promise((resolve) => {
    inNextFrame(() => {
      exitOne();
      resolve();
    });
  });
}

export function nativeFullscreen(element: SNElement, isActive: boolean): void {
  if (isActive) {
    if (didPush(element)) fire(element, "fullscreenchange");
    return;
  }
  if (!stack.includes(element)) return;
  if (stack.at(-1) === element) exitOne();
  else unfullscreen(element);
}

export function installFullscreen(): void {
  if (state.isInstalled) return;
  state.isInstalled = true;
  fullscreenHooks.removed = (element) => {
    if (stack.at(-1) === element) exitOne();
    unfullscreen(element);
  };
  fullscreenHooks.isActive = () => stack.length > 0;
  fullscreenHooks.didRequestClose = () => {
    if (stack.length === 0) return false;
    fullyExit();
    return true;
  };
  Object.defineProperty(SNElement.prototype, "requestFullscreen", {
    configurable: true,
    writable: true,
    value: async function requestFullscreen(
      this: unknown,
      options?: unknown,
    ): Promise<void> {
      if (!(this instanceof SNElement))
        throw new TypeError("Illegal invocation");
      return request(this, options);
    },
  });
  Object.defineProperties(SNDocument.prototype, {
    fullscreenElement: {
      configurable: true,
      enumerable: true,
      get(this: SNDocument): SNElement | null {
        const top = stack.at(-1);
        if (top == null || this !== document) return null;
        const target = retarget(top, this);
        return target instanceof SNElement ? target : null;
      },
      set(): void {},
    },
    fullscreenEnabled: {
      configurable: true,
      enumerable: true,
      get(this: SNDocument): boolean {
        return this === document;
      },
    },
    exitFullscreen: {
      configurable: true,
      writable: true,
      value: async function exitFullscreen(this: SNDocument): Promise<void> {
        if (this !== document) throw new TypeError("Document not active");
        return exit();
      },
    },
  });
}
