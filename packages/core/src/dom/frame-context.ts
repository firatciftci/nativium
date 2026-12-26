import type { SNDocument, SNElement } from "#renderer";
import type { EnginePage, LoadRequest, Source, Verdict } from "#web/load";
import { useFamily } from "#native/linked";
import {
  attachFrame,
  bodyOf,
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
  scriptHooks,
  setDocumentMode,
  setFrameWindow,
  setReadyState,
  slots,
} from "#renderer";
import { installRealmRuntime, realmHost } from "#web/classic-script";
import { dialogs, whileUnloading } from "#web/dialogs";
import {
  beforeUnloadEvent,
  dispatch,
  DOMException,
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
import { admit, appOrigin, load } from "#web/load";
import { logError } from "#web/messaging";
import { installDynamicImport, modulesOf } from "#web/modules";
import { isPrerendering } from "#web/prerender";
import { documentStorage } from "#web/storage";
import type { FrameNavigable } from "./navigation.ts";
import type { Sandbox } from "./sandbox.ts";
import { parentOf, setPolicies, sourceOf } from "./csp.ts";
import { renderDocument } from "./document-members.ts";
import { frameMembers, newDocument } from "./documents.ts";
import { childFrames } from "./frame.ts";
import { isIndex } from "./lists.ts";
import { windowDocument, windowLocation } from "./location-holder.ts";
import { frameNavigable } from "./navigation.ts";
import { openWindow } from "./popup.ts";
import { printDocument, registerFrameWindow } from "./print.ts";
import {
  addRealm,
  delayLoad,
  documentLoads,
  incumbentWindow,
  schedulers,
  setDocumentRealm,
  setWindowProxy,
} from "./realms.ts";
import {
  canNavigatePopup,
  hasFlag,
  isOpaque,
  sandboxOf,
  setSandbox,
} from "./sandbox.ts";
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
  "open",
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
  creator: Source;
  opener: object | null;
  isClosed: () => boolean;
  close: () => void;
};

export type Unshown = Extract<Verdict, { kind: "isolated" | "outside" }>;
type Shown = EnginePage | Extract<Verdict, { kind: "refused" }>;
export type Target = { url: URL; initiator: Source | null };
type Start = { sandbox: Sandbox; refusal: Verdict | null };

const contexts = new WeakMap<SNDocument, FrameContext>();
const generations = new WeakMap<object, () => number>();
const referrers = new WeakMap<SNDocument, string>();

export function addressOf(element: SNElement): URL | null {
  const src = element.getAttribute("src")?.trim() ?? "";
  if (src === "") return null;
  return URL.parse(src, element.baseURI);
}

function viewOf(owner: SNDocument): object | null {
  const context = contexts.get(owner);
  return context?.document === owner ? context.view : null;
}

export function windowOf(owner: SNDocument): unknown {
  return owner === document ? globalThis : viewOf(owner);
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
    if (name !== "document") descriptors[name] = forwarded(frame, name);
  descriptors.origin = replaceable(global, "origin", () => frame.origin);
  Object.defineProperties(global, descriptors);
  windowLocation.install(global, () => frame.location);
  windowDocument.install(global, () => frame.document);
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
    return dialogs({
      isClosed: () => this.closed,
      isSandboxed: () => this.#isModalBlocked,
    });
  }

  get #isModalBlocked(): boolean {
    return !hasFlag(sandboxOf(this.#context.document), "allow-modals");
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
    const body = bodyOf(this.#context.document);
    if (body != null && Reflect.get(body, "isContentEditable") === true)
      body.focus();
  }

  blur(): void {}

  close(): void {
    this.#context.auxiliary?.close();
  }

  open(url?: unknown, target?: unknown, features?: unknown): object | null {
    return isPrerendering()
      ? null
      : openWindow(url, target, features, this.#context.document);
  }

  print(): void {
    if (this.#isModalBlocked) {
      logError(
        "Ignored call to 'print()'. The document is sandboxed, and the 'allow-modals' keyword is not set.",
      );
      return;
    }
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

export function coveredWindow(facade: object, proxy: object | null): object {
  const realms = realmHost();
  if (realms?.createWindowProxy == null) return facade;
  if (proxy == null) return realms.createWindowProxy(standIn(facade));
  realms.setWindowProxyTarget?.(proxy, standIn(facade));
  const members = { location: windowLocation, document: windowDocument };
  for (const [name, member] of Object.entries(members))
    member.hold(proxy, () => {
      throw new DOMException(
        `Failed to read a named property '${name}' from 'Window': Blocked a frame with origin "${appOrigin()}" from accessing a cross-origin frame.`,
        "SecurityError",
      );
    });
  return proxy;
}

function standIn(facade: object): object {
  const realms = realmHost();
  if (realms?.standIn != null) return realms.standIn(facade);
  const global = realms?.create();
  if (global == null) return facade;
  for (const key of Reflect.ownKeys(global))
    Reflect.deleteProperty(global, key);
  Object.setPrototypeOf(global, facade);
  return global;
}

function isShown(verdict: Verdict): verdict is Shown {
  return (
    verdict.kind === "engine" || (verdict.kind === "refused" && verdict.isShown)
  );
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
  private requested: Start | null = null;
  private readonly sandbox: () => Sandbox;
  private readonly open: (verdict: Unshown) => void;
  private readonly cover: () => object;
  isUnloading = false;
  readonly element: SNElement;
  readonly frame: FrameNavigable;
  readonly auxiliary: Auxiliary | null;
  document: SNDocument;
  window: FrameWindow | null = null;

  constructor(
    element: SNElement,
    sandbox: () => Sandbox,
    open: (verdict: Unshown) => void,
    cover: () => object,
    auxiliary: Auxiliary | null = null,
    proxy: object | null = null,
  ) {
    useFamily("frames");
    this.proxy = realmHost()?.createWindowProxy == null ? null : proxy;
    this.element = element;
    this.sandbox = sandbox;
    this.open = (verdict) => {
      open(verdict);
      this.loaded();
    };
    this.cover = cover;
    this.auxiliary = auxiliary;
    this.document = newDocument("text/html", "about:blank");
    this.frame = frameNavigable({
      document: () => this.document,
      fire: (event) => {
        this.fire(event, event.type === "beforeunload");
      },
      leave: (url, initiator, commit, unload, source, body) => {
        this.navigate(url, initiator, commit, unload, source, body);
      },
      isPopupFor: (source) =>
        auxiliary != null &&
        canNavigatePopup(
          sandboxOf(source),
          auxiliary.opener != null && auxiliary.opener === windowOf(source),
        ),
      isInitial: () => this.isInitial,
      isLoaded: () => this.isComplete,
    });
    this.window = this.openWindow();
  }

  private requesting(start: Start, run: () => void): void {
    this.requested = start;
    try {
      run();
    } finally {
      this.requested = null;
    }
  }

  private creator(): Source {
    return this.auxiliary?.creator ?? sourceOf(ownerOf(this.element));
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

  private blank(sandbox: Sandbox): SNDocument {
    const created = newDocument("text/html", "about:blank");
    setSandbox(created, sandbox);
    const { policies, self } = this.creator();
    if (policies != null) setPolicies(created, policies, self);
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
      setDocumentRealm(owner, this.window.global);
    this.coverWith(isOpaque(sandboxOf(owner)) ? this.cover() : null);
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

  private request(
    url: URL,
    initiator: Source | null,
    source: string | null,
    sandbox: Sandbox,
    body: BodyInit | null,
  ): LoadRequest {
    const { element, auxiliary } = this;
    return {
      kind: auxiliary == null ? "frame" : "popup",
      url,
      initiator,
      parent: auxiliary == null ? parentOf(ownerOf(element)) : null,
      sandbox,
      body,
      markup:
        url.href === "about:srcdoc"
          ? (source ?? element.getAttribute("srcdoc") ?? "")
          : "",
    };
  }

  private navigate(
    url: URL,
    initiator: Source | null,
    commit: (url: URL) => void,
    unload: "fired" | "now" | "later",
    source: string | null,
    body: BodyInit | null,
  ): void {
    this.token += 1;
    const { sandbox, refusal } = this.requested ?? {
      sandbox: this.sandbox(),
      refusal: null,
    };
    const request = this.request(url, initiator, source, sandbox, body);
    const admitted = refusal ?? admit(request);
    if (admitted != null && !isShown(admitted)) {
      this.leave(admitted);
      return;
    }
    const { token, window } = this;
    const isCurrent = (): boolean =>
      token === this.token && window != null && this.window === window;
    const beforeUnload = (): void => {
      if (unload !== "fired" && !this.isInitial)
        this.fire(beforeUnloadEvent(), true);
    };
    if (unload === "now") beforeUnload();
    void load(request, admitted).then((verdict) => {
      setTimeout(() => {
        if (!isCurrent()) return;
        if (!isShown(verdict)) {
          this.leave(verdict);
          return;
        }
        if (unload === "later") beforeUnload();
        this.replace(verdict, () => {
          commit(verdict.url);
        });
      }, 0);
    });
  }

  private leave(verdict: Exclude<Verdict, EnginePage>): void {
    if (verdict.kind === "refused") this.loaded();
    else this.open(verdict);
  }

  private replace(shown: Shown, commit: () => void): void {
    const { url } = shown;
    const isRefused = shown.kind === "refused";
    if (!this.isInitial) {
      this.unload();
      this.renew();
    }
    commit();
    this.isInitial = false;
    this.isComplete = false;
    const next = newDocument("text/html", url.href);
    referrers.set(next, this.frame.referrer());
    setSandbox(next, isRefused ? new Set() : shown.sandbox);
    if (!isRefused) setPolicies(next, shown.policies, shown.self);
    slots(next).visibilityState = slots(document).visibilityState;
    this.attach(next);
    this.document = next;
    setReadyState(next, "loading");
    renderDocument(next, isRefused ? "" : shown.markup, { isScriptable: true });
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

  coverWith(facade: object | null): void {
    const { proxy, window } = this;
    if (proxy == null || window == null) return;
    if (facade != null) {
      coveredWindow(facade, proxy);
      return;
    }
    realmHost()?.setWindowProxyTarget?.(proxy, window.global);
    windowLocation.hold(proxy, () => this.frame.view().location);
    windowDocument.hold(proxy, () => this.document);
  }

  get view(): object | null {
    if (this.window == null || (this.isOpaque && this.proxy == null))
      return null;
    return this.proxy ?? this.window.global;
  }

  get isOpaque(): boolean {
    return isOpaque(sandboxOf(this.document));
  }

  start(
    sandbox = this.sandbox(),
    refusal: Verdict | null = null,
    target: Target | null = null,
  ): void {
    const owner = ownerOf(this.element);
    if (owner !== document && Reflect.get(owner, "readyState") !== "complete")
      delayLoad(
        owner,
        new Promise((resolve) => {
          this.loaded = resolve;
        }),
      );
    this.document = this.blank(sandbox);
    if (target != null) {
      const { element } = this;
      this.srcdoc = element.getAttribute("srcdoc");
      this.src = addressOf(element)?.href ?? "about:blank";
      this.requesting({ sandbox, refusal }, () => {
        this.frame.navigate(target.url, target.initiator);
      });
      return;
    }
    if (this.sync(false, { sandbox, refusal })) return;
    this.load();
    this.isComplete = true;
  }

  sync(isRequested: boolean, start: Start): boolean {
    const srcdoc = this.element.getAttribute("srcdoc");
    if (srcdoc != null) {
      if (!isRequested && srcdoc === this.srcdoc) return false;
      this.srcdoc = srcdoc;
      this.requesting(start, () => {
        this.frame.srcdoc(srcdoc, this.creator());
      });
      return true;
    }
    const url = addressOf(this.element) ?? new URL("about:blank");
    const wasSrcdoc = this.srcdoc != null;
    if (!isRequested && !wasSrcdoc && url.href === this.src) return false;
    this.srcdoc = null;
    this.src = url.href;
    if (!wasSrcdoc && this.isInitial && url.href === "about:blank")
      return false;
    this.requesting(start, () => {
      this.frame.navigate(url, this.creator());
    });
    return true;
  }

  close(): void {
    if (!this.isInitial) this.unload();
    clearSelection(documentSelection(this.document));
    this.generation += 1;
    this.token += 1;
    this.frame.close();
    this.window = null;
    this.loaded();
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

frameMembers.defaultView = { get: viewOf };
frameMembers.referrer = { get: (owner) => referrers.get(owner) ?? "" };
frameMembers.getSelection = {
  value: (owner) =>
    contexts.get(owner)?.document === owner ? documentSelection(owner) : null,
};
frameMembers.elementFromPoint = {
  value: (owner, ...args) => frameHit(owner, args),
};
