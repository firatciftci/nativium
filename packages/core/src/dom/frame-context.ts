import type { SNDocument, SNElement } from "#renderer";
import {
  attachFrame,
  document,
  documentSelection,
  SNElement as ElementClass,
  frameHooks,
  frameRootOf,
  frameViewport,
  hitElement,
  ownerOf,
  pointArguments,
  policyHooks,
  retarget,
  scriptable,
  scriptHooks,
  setDocumentMode,
  setFrameWindow,
  setReadyState,
} from "#renderer";
import { fixRealm, installRealmRuntime, realmHost } from "#web/classic-script";
import {
  dispatch,
  Event,
  EVENT_OWNER,
  EventTarget,
  getHandler,
  handlerTarget,
  MessageEvent,
  setHandler,
  trust,
} from "#web/events";
import { exposeInterfaces, replaceable } from "#web/idl";
import { installDynamicImport, modulesOf } from "#web/modules";
import { renderDocument } from "./document-members.ts";
import { frameMembers, newDocument } from "./documents.ts";
import { childFrames } from "./frame.ts";
import { isIndex } from "./lists.ts";
import { frameNavigation } from "./navigation.ts";
import {
  addRealm,
  delayLoad,
  documentLoads,
  documentRealms,
  incumbentGlobal,
  schedulers,
} from "./realms.ts";
import { clearSelection } from "./selection.ts";
import { matchMediaIn, WINDOW_EVENTS, windowInterface } from "./window.ts";

const OWN = new Set([
  "window",
  "self",
  "frames",
  "parent",
  "top",
  "frameElement",
  "document",
  "location",
  "navigation",
  "length",
  "name",
  "origin",
  "innerWidth",
  "innerHeight",
  "outerWidth",
  "outerHeight",
  "scrollX",
  "scrollY",
  "pageXOffset",
  "pageYOffset",
  "scrollTo",
  "scroll",
  "scrollBy",
  "closed",
  "opener",
  "getSelection",
  "matchMedia",
  "postMessage",
  "focus",
  "blur",
  "close",
  "print",
]);

const EVENT_TARGET = [
  "addEventListener",
  "removeEventListener",
  "dispatchEvent",
];
const RUNTIME_GLOBALS = new Set([
  "clearTimeout",
  "clearInterval",
  "clearImmediate",
  "print",
]);

const contexts = new WeakMap<SNDocument, FrameContext>();

export function isLocalFrame(element: SNElement): boolean {
  if (element.hasAttribute("srcdoc")) return true;
  const src = element.getAttribute("src")?.trim() ?? "";
  return src === "" || src.toLowerCase() === "about:blank";
}

function appOrigin(): string {
  try {
    return new URL(document.URL).origin;
  } catch {
    return "null";
  }
}

function windowOf(owner: SNDocument): unknown {
  return owner === document ? globalThis : owner.defaultView;
}

function forwarded(frame: FrameWindow, name: string): PropertyDescriptor {
  const own = Object.getOwnPropertyDescriptor(FrameWindow.prototype, name);
  const method: unknown =
    own?.value ?? Reflect.get(EventTarget.prototype, name);
  if (typeof method === "function" && own?.get == null)
    return {
      configurable: true,
      enumerable: true,
      writable: true,
      value: (...args: Array<unknown>): unknown =>
        Reflect.apply(method, frame, args),
    };
  return {
    configurable: true,
    enumerable: true,
    get: (): unknown => Reflect.get(frame, name),
  };
}

function readThrough(global: object, name: string): PropertyDescriptor {
  return {
    configurable: true,
    get: (): unknown => Reflect.get(globalThis, name),
    set: (value: unknown) => {
      Object.defineProperty(global, name, {
        configurable: true,
        enumerable: true,
        writable: true,
        value,
      });
    },
  };
}

function realmWindow(frame: FrameWindow): object | null {
  const global = realmHost()?.create() ?? null;
  if (global == null) return null;
  addRealm(global);
  const descriptors: PropertyDescriptorMap = {};
  for (const event of WINDOW_EVENTS.split(" "))
    descriptors[`on${event}`] = {
      configurable: true,
      enumerable: true,
      get: (): unknown => getHandler(global, `on${event}`),
      set: (value: unknown) => {
        setHandler(global, `on${event}`, value);
      },
    };
  for (const name of Object.getOwnPropertyNames(globalThis))
    if (
      !name.startsWith("on") &&
      !isIndex(name) &&
      (RUNTIME_GLOBALS.has(name) || !Reflect.has(global, name))
    )
      descriptors[name] = readThrough(global, name);
  Object.assign(descriptors, schedulers(global));
  for (const name of [...OWN, ...EVENT_TARGET])
    descriptors[name] = forwarded(frame, name);
  descriptors.origin = replaceable(global, "origin", () => frame.origin);
  Object.defineProperties(global, descriptors);
  installRealmRuntime(global);
  fixRealm(global);
  const type = windowInterface(() => frame.document);
  Object.defineProperty(global, "Window", {
    value: type,
    writable: true,
    configurable: true,
  });
  exposeInterfaces(global);
  Object.setPrototypeOf(global, type.prototype);
  installDynamicImport(global, modulesOf(global), () =>
    Reflect.get(Reflect.get(frame, "document"), "baseURI"),
  );
  handlerTarget(global, frame);
  return global;
}

export class FrameWindow extends EventTarget {
  #context: FrameContext;
  readonly global: object;

  constructor(context: FrameContext) {
    super();
    this.#context = context;
    this.global = realmWindow(this) ?? this;
    if (this.global !== this) return;
    Object.defineProperty(
      this,
      "origin",
      replaceable(this, "origin", () => appOrigin()),
    );
    for (const name of Object.getOwnPropertyNames(globalThis)) {
      if (
        OWN.has(name) ||
        name.startsWith("on") ||
        isIndex(name) ||
        Reflect.has(this, name)
      )
        continue;
      Object.defineProperty(this, name, {
        configurable: true,
        get: (): unknown => Reflect.get(globalThis, name),
      });
    }
  }

  get #scroller(): SNElement | null {
    return this.#context.document.scrollingElement;
  }

  override [EVENT_OWNER](): object {
    return this.global;
  }

  get window(): object {
    return this.global;
  }

  get self(): object {
    return this.global;
  }

  get frames(): object {
    return this.global;
  }

  get parent(): unknown {
    return this.closed ? null : windowOf(ownerOf(this.#context.element));
  }

  get top(): unknown {
    return this.closed ? null : globalThis;
  }

  get frameElement(): SNElement | null {
    return this.closed ? null : this.#context.element;
  }

  get document(): SNDocument {
    return this.#context.document;
  }

  get location(): Record<string, unknown> {
    const href = this.#context.document.URL;
    const [protocol = "", pathname = ""] = href.split(":", 2);
    return {
      href,
      origin: appOrigin(),
      protocol: `${protocol}:`,
      host: "",
      hostname: "",
      port: "",
      pathname,
      search: "",
      hash: "",
      ancestorOrigins: [appOrigin()],
      toString: () => href,
      assign: () => {},
      replace: () => {},
      reload: () => {},
    };
  }

  get navigation(): object {
    return this.#context.navigation.navigation;
  }

  get length(): number {
    return childFrames(this.#context.document).length;
  }

  get name(): string {
    return this.#context.element.getAttribute("name") ?? "";
  }

  get origin(): string {
    return appOrigin();
  }

  get innerWidth(): number {
    return Math.round(frameViewport(this.#context.document)[2]);
  }

  get innerHeight(): number {
    return Math.round(frameViewport(this.#context.document)[3]);
  }

  get outerWidth(): number {
    return this.innerWidth;
  }

  get outerHeight(): number {
    return this.innerHeight;
  }

  get scrollX(): number {
    return this.#scroller?.scrollLeft ?? 0;
  }

  get scrollY(): number {
    return this.#scroller?.scrollTop ?? 0;
  }

  get pageXOffset(): number {
    return this.scrollX;
  }

  get pageYOffset(): number {
    return this.scrollY;
  }

  scrollTo(...args: Parameters<SNElement["scrollTo"]>): void {
    this.#scroller?.scrollTo(...args);
  }

  scroll(...args: Parameters<SNElement["scrollTo"]>): void {
    this.#scroller?.scrollTo(...args);
  }

  scrollBy(...args: Parameters<SNElement["scrollBy"]>): void {
    this.#scroller?.scrollBy(...args);
  }

  get closed(): boolean {
    return this.#context.window !== this || !this.#context.element.isConnected;
  }

  get opener(): null {
    return null;
  }

  getSelection(): unknown {
    return this.closed ? null : this.#context.document.getSelection();
  }

  matchMedia(query: unknown): unknown {
    return matchMediaIn(String(query), frameRootOf(this.#context.document));
  }

  postMessage(message: unknown, options?: unknown): void {
    const target: unknown =
      typeof options === "object" && options != null
        ? Reflect.get(options, "targetOrigin")
        : options;
    const origin = appOrigin();
    if (target != null && target !== "*" && target !== "/" && target !== origin)
      return;
    const data: unknown = structuredClone(message);
    const source = incumbentGlobal();
    setTimeout(() => {
      const event = new MessageEvent("message", { data, origin, source });
      trust(event);
      dispatch(this, event);
    }, 0);
  }

  focus(): void {
    const { body } = this.#context.document;
    if (Reflect.get(body, "isContentEditable") === true) body.focus();
  }

  blur(): void {}

  close(): void {}

  print(): void {
    const print = Reflect.get(globalThis, "print");
    if (typeof print === "function") Reflect.apply(print, globalThis, []);
  }
}

export class FrameContext {
  private srcdoc: string | null = null;
  private loaded: () => void = () => {};
  readonly element: SNElement;
  readonly navigation = frameNavigation();
  document: SNDocument;
  window: FrameWindow | null = null;

  constructor(element: SNElement) {
    this.element = element;
    this.window = new FrameWindow(this);
    this.document = newDocument("text/html", "about:blank");
  }

  private blank(): SNDocument {
    const created = newDocument("text/html", "about:blank");
    this.attach(created);
    renderDocument(created, "");
    return created;
  }

  private attach(owner: SNDocument): void {
    clearSelection(documentSelection(this.document));
    contexts.set(owner, this);
    attachFrame(this.element, owner);
    if (this.window == null) return;
    setFrameWindow(owner, this.window);
    if (this.window.global !== this.window)
      documentRealms.set(owner, this.window.global);
  }

  private advance(owner: SNDocument, state: DocumentReadyState): void {
    setReadyState(owner, state);
    fireAt(owner, "readystatechange", false);
  }

  private load(): void {
    this.loaded();
    if (this.window != null) {
      const event = new Event("load");
      trust(event);
      dispatch(this.window, event, this.document);
    }
    fireAt(this.element, "load", false);
  }

  start(): void {
    const owner = ownerOf(this.element);
    if (owner !== document && Reflect.get(owner, "readyState") !== "complete")
      delayLoad(
        owner,
        new Promise((resolve) => {
          this.loaded = resolve;
        }),
      );
    this.document = this.blank();
    if (this.element.hasAttribute("srcdoc")) this.sync();
    else this.load();
  }

  sync(): void {
    const srcdoc = this.element.getAttribute("srcdoc");
    if (srcdoc === this.srcdoc) return;
    this.srcdoc = srcdoc;
    const { window } = this;
    setTimeout(() => {
      if (this.window !== window || this.srcdoc !== srcdoc) return;
      const next = newDocument(
        "text/html",
        srcdoc == null ? "about:blank" : "about:srcdoc",
      );
      this.attach(next);
      this.document = next;
      this.navigation.commit(next.URL);
      setReadyState(next, "loading");
      scriptable(() => {
        renderDocument(next, srcdoc ?? "");
      });
      if (srcdoc != null) setDocumentMode(next, "no-quirks");
      policyHooks.inserted();
      frameHooks.inserted();
      scriptHooks.inserted();
      this.advance(next, "interactive");
      void Promise.allSettled(documentLoads.get(next) ?? []).then(() => {
        if (this.window !== window || this.document !== next) return;
        fireAt(next, "DOMContentLoaded", true);
        this.advance(next, "complete");
        this.load();
      });
    }, 0);
  }

  close(): void {
    clearSelection(documentSelection(this.document));
    this.window = null;
    attachFrame(this.element, null);
  }
}

function fireAt(target: EventTarget, type: string, isBubbling: boolean): void {
  const event = new Event(type, { bubbles: isBubbling });
  trust(event);
  dispatch(target, event);
}

function frameHit(owner: SNDocument, args: Array<unknown>): SNElement | null {
  const [x, y] = pointArguments(args, "elementFromPoint", "Document");
  const [left, top, width, height] = frameViewport(owner);
  if (x < 0 || y < 0 || x > width || y > height) return null;
  const hit = hitElement(x + left, y + top);
  if (hit == null) return null;
  const found = retarget(hit, owner);
  return found instanceof ElementClass && ownerOf(found) === owner
    ? found
    : null;
}

frameMembers.defaultView = {
  get: (owner) => {
    const context = contexts.get(owner);
    return context?.document === owner
      ? (context.window?.global ?? null)
      : null;
  },
};
frameMembers.getSelection = {
  value: (owner) =>
    contexts.get(owner)?.document === owner ? documentSelection(owner) : null,
};
frameMembers.elementFromPoint = {
  value: (owner, ...args) => frameHit(owner, args),
};
