import type { SNDocument, SNElement } from "#renderer";
import { useFamily } from "#native/linked";
import {
  attachFrame,
  document,
  documentSelection,
  SNElement as ElementClass,
  frameHooks,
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
  slots,
} from "#renderer";
import { installRealmRuntime, realmHost } from "#web/classic-script";
import { internalFetch } from "#web/csp";
import { dialogs, whileUnloading } from "#web/dialogs";
import {
  beforeUnloadEvent,
  dispatch,
  Event,
  EVENT_OWNER,
  EventTarget,
  getHandler,
  handlerTarget,
  MessageEvent,
  PageTransitionEvent,
  setHandler,
  trust,
} from "#web/events";
import { exposeInterfaces, installToString, replaceable } from "#web/idl";
import { installDynamicImport, modulesOf } from "#web/modules";
import { documentStorage } from "#web/storage";
import type { FrameNavigable } from "./navigation.ts";
import { renderDocument } from "./document-members.ts";
import { frameMembers, newDocument } from "./documents.ts";
import { childFrames } from "./frame.ts";
import { isIndex } from "./lists.ts";
import { frameNavigable, referrerOf } from "./navigation.ts";
import { printDocument, registerFrameWindow } from "./print.ts";
import {
  addRealm,
  delayLoad,
  documentLoads,
  documentRealms,
  incumbentWindow,
  schedulers,
  setWindowProxy,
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
  "history",
  "navigation",
  "length",
  "name",
  "origin",
  "localStorage",
  "sessionStorage",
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
  "alert",
  "confirm",
  "prompt",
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
]);

type Auxiliary = {
  opener: object | null;
  isClosed: () => boolean;
  close: () => void;
};

const contexts = new WeakMap<SNDocument, FrameContext>();
const generations = new WeakMap<object, () => number>();
const referrers = new WeakMap<SNDocument, string>();

function sourceOf(element: SNElement): URL | null {
  const src = element.getAttribute("src")?.trim() ?? "";
  if (src === "") return null;
  return URL.parse(src, element.baseURI);
}

export function isLocalFrame(element: SNElement): boolean {
  if (element.hasAttribute("srcdoc")) return true;
  const url = sourceOf(element);
  return (
    url == null || url.href === "about:blank" || url.origin === appOrigin()
  );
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
  const descriptor: PropertyDescriptor = {
    configurable: true,
    enumerable: true,
    get: (): unknown => Reflect.get(frame, name),
  };
  if (own?.set != null)
    descriptor.set = (value: unknown) => {
      Reflect.set(frame, name, value);
    };
  return descriptor;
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
  Object.assign(
    descriptors,
    schedulers(global, generations.get(frame) ?? (() => 0)),
  );
  for (const name of [...OWN, ...EVENT_TARGET])
    descriptors[name] = forwarded(frame, name);
  descriptors.origin = replaceable(global, "origin", () => frame.origin);
  Object.defineProperties(global, descriptors);
  installRealmRuntime(global);
  installToString(global);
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

  constructor(context: FrameContext, generation: () => number) {
    super();
    this.#context = context;
    generations.set(this, generation);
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

  #dialogs(): ReturnType<typeof dialogs> {
    const { element } = this.#context;
    return dialogs({
      isClosed: () => this.closed,
      isSandboxed: () =>
        element.hasAttribute("sandbox") &&
        !(element.getAttribute("sandbox") ?? "")
          .split(/[\t\n\f\r ]+/u)
          .includes("allow-modals"),
    });
  }

  get #scroller(): SNElement | null {
    return this.#context.document.scrollingElement;
  }

  override [EVENT_OWNER](): object {
    return this.#context.view ?? this.global;
  }

  get window(): object {
    return this.#context.view ?? this.global;
  }

  get self(): object {
    return this.#context.view ?? this.global;
  }

  get frames(): object {
    return this.#context.view ?? this.global;
  }

  get parent(): unknown {
    if (this.closed) return null;
    return this.#context.auxiliary == null
      ? windowOf(ownerOf(this.#context.element))
      : this.window;
  }

  get top(): unknown {
    if (this.closed) return null;
    return this.#context.auxiliary == null ? globalThis : this.window;
  }

  get frameElement(): SNElement | null {
    return this.closed || this.#context.auxiliary != null
      ? null
      : this.#context.element;
  }

  get document(): SNDocument {
    return this.#context.document;
  }

  get localStorage(): Storage {
    return documentStorage(this.#context.document, localStorage);
  }

  get sessionStorage(): Storage {
    return documentStorage(this.#context.document, sessionStorage);
  }

  get location(): object {
    return this.#context.frame.view().location;
  }

  set location(value: unknown) {
    Reflect.set(this.#context.frame.view().location, "href", value);
  }

  get history(): object {
    return this.#context.frame.view().history;
  }

  get navigation(): object {
    return this.#context.frame.view().navigation;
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
    const { auxiliary } = this.#context;
    if (auxiliary != null)
      return this.#context.window !== this || auxiliary.isClosed();
    return (
      this.#context.window !== this ||
      (!this.#context.element.isConnected && !this.#context.isUnloading)
    );
  }

  get opener(): unknown {
    return this.closed ? null : (this.#context.auxiliary?.opener ?? null);
  }

  getSelection(): unknown {
    return this.closed ? null : this.#context.document.getSelection();
  }

  matchMedia(query: unknown): unknown {
    if (this.closed) return null;
    return matchMediaIn(String(query), this.#context.document);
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
    const source = incumbentWindow();
    const { window } = this.#context;
    setTimeout(() => {
      if (window == null || this.#context.window !== window) return;
      const event = new MessageEvent("message", { data, origin, source });
      trust(event);
      dispatch(window, event);
    }, 0);
  }

  focus(): void {
    const { body } = this.#context.document;
    if (Reflect.get(body, "isContentEditable") === true) body.focus();
  }

  blur(): void {}

  close(): void {
    this.#context.auxiliary?.close();
  }

  print(): void {
    printDocument(this.#context.document);
  }

  alert(...args: Array<unknown>): void {
    this.#dialogs().alert(...args);
  }

  confirm(...args: Array<unknown>): boolean {
    return this.#dialogs().confirm(...args);
  }

  prompt(...args: Array<unknown>): string | null {
    return this.#dialogs().prompt(...args);
  }
}

export class FrameContext {
  private srcdoc: string | null = null;
  private src: string | null = null;
  private loaded: () => void = () => {};
  private token = 0;
  private generation = 0;
  private isInitial = true;
  private isComplete = false;
  private proxy: object | null = null;
  isUnloading = false;
  readonly element: SNElement;
  readonly frame: FrameNavigable;
  readonly auxiliary: Auxiliary | null;
  document: SNDocument;
  window: FrameWindow | null = null;

  constructor(
    element: SNElement,
    open: (url: string) => void,
    auxiliary: Auxiliary | null = null,
  ) {
    useFamily("frames");
    this.element = element;
    this.auxiliary = auxiliary;
    this.document = newDocument("text/html", "about:blank");
    this.frame = frameNavigable({
      document: () => this.document,
      fire: (event) => {
        this.fire(event, event.type === "beforeunload");
      },
      leave: (url, commit, unload, source) => {
        this.navigate(url, commit, unload, source);
      },
      open: (url) => {
        open(url.href);
      },
      isInitial: () => this.isInitial,
      isLoaded: () => this.isComplete,
    });
    this.window = this.openWindow();
  }

  private openWindow(): FrameWindow {
    const window = new FrameWindow(this, () => this.generation);
    const { global } = window;
    const realms = realmHost();
    if (
      global === window ||
      realms?.createWindowProxy == null ||
      realms.setWindowProxyTarget == null
    )
      return window;
    if (this.proxy == null) this.proxy = realms.createWindowProxy(global);
    else realms.setWindowProxyTarget(this.proxy, global);
    setWindowProxy(global, this.proxy);
    Object.defineProperty(global, "globalThis", {
      value: this.proxy,
      writable: true,
      configurable: true,
    });
    return window;
  }

  private fire(event: Event, isDocumentTarget: boolean): void {
    if (this.window == null) return;
    trust(event);
    dispatch(this.window, event, isDocumentTarget ? this.document : null);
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
    registerFrameWindow(owner, () => this.window);
    attachFrame(this.element, owner);
    this.frame.adopt(owner);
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

  private unload(): void {
    const { document: owner } = this;
    this.isUnloading = true;
    try {
      whileUnloading("pagehide", () => {
        this.fire(
          new PageTransitionEvent("pagehide", { persisted: false }),
          true,
        );
      });
      if (slots(owner).visibilityState !== "visible") return;
      slots(owner).visibilityState = "hidden";
      fireAt(owner, "visibilitychange", true);
    } finally {
      this.isUnloading = false;
    }
  }

  private renew(): void {
    this.generation += 1;
    this.window = this.openWindow();
  }

  private async markup(url: URL, source: string | null): Promise<string> {
    if (url.href === "about:srcdoc")
      return source ?? this.element.getAttribute("srcdoc") ?? "";
    if (url.protocol === "about:") return "";
    try {
      const response = await internalFetch(url.href);
      return await response.text();
    } catch {
      return "";
    }
  }

  private navigate(
    url: URL,
    commit: () => void,
    unload: "fired" | "now" | "later",
    source: string | null,
  ): void {
    this.token += 1;
    const { token, window } = this;
    const isCurrent = (): boolean =>
      token === this.token && window != null && this.window === window;
    const beforeUnload = (): void => {
      if (unload !== "fired" && !this.isInitial)
        this.fire(beforeUnloadEvent(), true);
    };
    if (unload === "now") beforeUnload();
    void this.markup(url, source).then((markup) => {
      setTimeout(() => {
        if (!isCurrent()) return;
        if (unload === "later") beforeUnload();
        this.replace(url, markup, commit);
      }, 0);
    });
  }

  private replace(url: URL, markup: string, commit: () => void): void {
    if (!this.isInitial) {
      this.unload();
      this.renew();
    }
    commit();
    this.isInitial = false;
    this.isComplete = false;
    const next = newDocument("text/html", url.href);
    referrers.set(next, this.frame.referrer());
    slots(next).visibilityState = slots(document).visibilityState;
    this.attach(next);
    this.document = next;
    setReadyState(next, "loading");
    scriptable(() => {
      renderDocument(next, markup);
    });
    if (url.href === "about:srcdoc") setDocumentMode(next, "no-quirks");
    policyHooks.inserted();
    frameHooks.inserted();
    scriptHooks.inserted();
    this.advance(next, "interactive");
    const { window } = this;
    void Promise.allSettled(documentLoads.get(next) ?? []).then(() => {
      if (this.window !== window || this.document !== next) return;
      fireAt(next, "DOMContentLoaded", true);
      this.advance(next, "complete");
      this.load();
      this.fire(
        new PageTransitionEvent("pageshow", { persisted: false }),
        true,
      );
      setTimeout(() => {
        if (this.document === next) this.isComplete = true;
      }, 0);
    });
  }

  cover(target: object | null): void {
    if (this.proxy == null || this.window == null) return;
    realmHost()?.setWindowProxyTarget?.(
      this.proxy,
      target ?? this.window.global,
    );
  }

  get view(): object | null {
    return this.window == null ? null : (this.proxy ?? this.window.global);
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
    if (this.sync()) return;
    this.load();
    this.isComplete = true;
  }

  sync(): boolean {
    const srcdoc = this.element.getAttribute("srcdoc");
    if (srcdoc != null) {
      if (srcdoc === this.srcdoc) return false;
      this.srcdoc = srcdoc;
      this.frame.srcdoc(srcdoc, referrerOf(ownerOf(this.element)));
      return true;
    }
    const url = sourceOf(this.element) ?? new URL("about:blank");
    const wasSrcdoc = this.srcdoc != null;
    if (!wasSrcdoc && url.href === this.src) return false;
    this.srcdoc = null;
    this.src = url.href;
    if (!wasSrcdoc && this.isInitial && url.href === "about:blank")
      return false;
    this.frame.navigate(url, referrerOf(ownerOf(this.element)));
    return true;
  }

  close(): void {
    if (!this.isInitial) this.unload();
    clearSelection(documentSelection(this.document));
    this.generation += 1;
    this.token += 1;
    this.frame.close();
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

export function frameWindowOf(owner: SNDocument): FrameWindow | null {
  const context = contexts.get(owner);
  return context?.document === owner ? context.window : null;
}

frameMembers.defaultView = {
  get: (owner) => {
    const context = contexts.get(owner);
    return context?.document === owner ? context.view : null;
  },
};
frameMembers.referrer = { get: (owner) => referrers.get(owner) ?? "" };
frameMembers.getSelection = {
  value: (owner) =>
    contexts.get(owner)?.document === owner ? documentSelection(owner) : null,
};
frameMembers.elementFromPoint = {
  value: (owner, ...args) => frameHit(owner, args),
};
