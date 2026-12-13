import type { Host } from "#host";
import type { Profile } from "#profile";
import type { SNElement } from "#renderer";
import type { ScreenOrientation } from "#web/device";
import type { BrowserIdentity, DeviceSystem } from "#web/user-agent";
import { permissionsChanged, setPermissionControls } from "#native/permissions";
import { profile } from "#profile";
import {
  didBeginFrame,
  didRequestClose,
  document,
  elementById,
  elementWithId,
  flush,
  handlerDescriptors,
  html,
  HTMLDocument,
  interfaces,
  keyboardMoved,
  nativeHost,
  nextNodeId,
  onFlush,
  onLayout,
  pseudoNodeOf,
  scrollToFragment,
  selection,
  slots,
  SNCharacterData,
  SNComment,
  SNDocument,
  SNFragment,
  SNNode,
  SNShadowRoot,
  SNText,
  SVGAnimatedString,
} from "#renderer";
import {
  ClipboardEvent,
  ClipboardItem,
  DataTransfer,
  DataTransferItem,
  DataTransferItemList,
  DragEvent,
  installClipboard,
} from "#web/clipboard";
import Clipboard from "#web/clipboard.native";
import {
  deserialize,
  markPlatform,
  serialize,
  serializeMessage,
} from "#web/clone";
import { exposeMemory } from "#web/console";
import { contactsInterfaces, installContacts } from "#web/contacts";
import { createStorageManager, StorageManager } from "#web/data-store";
import {
  deviceInterfaces,
  didOrientationChange,
  installDevice,
  orientationAngle,
  orientationChanged,
  releaseWakeLocks,
  screenOrientation,
} from "#web/device";
import {
  CompositionEvent,
  ContentVisibilityAutoStateChangeEvent,
  currentEvent,
  CustomEvent,
  dispatch,
  DOMException,
  ErrorEvent,
  Event,
  EventTarget,
  FocusEvent,
  FormDataEvent,
  HashChangeEvent,
  InputEvent,
  KeyboardEvent,
  makePassiveByDefault,
  MediaQueryListEvent,
  MouseEvent,
  PageTransitionEvent,
  PointerEvent,
  PopStateEvent,
  PromiseRejectionEvent,
  SnapEvent,
  SubmitEvent,
  ToggleEvent,
  Touch,
  TouchEvent,
  TouchList,
  trust,
  UIEvent,
  uncaughtEvent,
  userActivation,
  UserActivation,
  WheelEvent,
  withEventHandlers,
} from "#web/events";
import { FileList } from "#web/form-data";
import {
  gamepadVisibility,
  installGamepad,
  navigatorGamepad,
} from "#web/gamepad";
import {
  geolocationInterfaces,
  geolocationVisibility,
  installGeolocation,
} from "#web/geolocation";
import { DOMRectReadOnly } from "#web/geometry";
import { exposeInterfaces, idl, slotted } from "#web/idl";
import { installCrossOriginIsolated } from "#web/isolation";
import { fromCodeUnits } from "#web/keys";
import { lockManager } from "#web/locks";
import {
  installMediaSession,
  mediaSessionInterfaces,
} from "#web/media-session";
import { part } from "#web/parts";
import {
  installWindowPerformance,
  rawTime,
  relativeTime,
  shouldWatchPaint,
  visibilityChanged,
} from "#web/performance";
import { installPermissions } from "#web/permissions";
import { installRenderTiming, runScript, urlChanged } from "#web/rendering";
import { installSensors, sensorsVisibility } from "#web/sensors";
import { installSharing } from "#web/share";
import { hostDataStore, StorageEvent } from "#web/storage";
import Storage from "#web/storage.native";
import System from "#web/system.native";
import {
  browserIdentity,
  DEVICE_SYSTEMS,
  NavigatorUAData,
  navigatorUAData,
  setIdentitySource,
} from "#web/user-agent";
import type { SavedFormState } from "./form-state.ts";
import { installAnimations } from "./animation.ts";
import { canvasWindowGlobals, installCanvas } from "./canvas.ts";
import { stagedHtml } from "./clipboard-html.ts";
import { installCollections } from "./collections.ts";
import { installCustomElements } from "./custom-elements.ts";
import { installDialogs } from "./dialog.ts";
import { PermissionsPolicy } from "./document-members.ts";
import { methodGlobals } from "./documents.ts";
import { installFonts } from "./fonts.ts";
import { restoreFormState, saveFormState } from "./form-state.ts";
import { childFrames, installFrames, postMessage } from "./frame.ts";
import { installMedia, mediaWindowGlobals } from "./media.ts";
import { MutationObserver, MutationRecord } from "./mutation.ts";
import {
  installNamedProperties,
  windowProperties,
} from "./named-properties.ts";
import { installReferrerPolicy } from "./referrer.ts";
import { installScripts } from "./script.ts";
import { CaretPosition, Range, Selection } from "./selection.ts";
import { DOMStringMap } from "./string-map.ts";
import { installStyleMaps } from "./style-map.ts";
import { computedStyle } from "./style.ts";
import "./inline-handlers.ts";
import { installStyleSheets } from "./stylesheet.ts";
import { installSvg } from "./svg-dom.ts";
import { DOMTokenList } from "./token-list.ts";
import { installTraversal } from "./traversal.ts";
import { ValidityState } from "./validity-state.ts";
import { watchWindowListeners, windowTarget } from "./window-target.ts";
import { xmlGlobals } from "./xml.ts";

type Entry = {
  url: URL;
  state: unknown;
  document: number;
  scrollRestoration: ScrollRestoration;
  formState?: SavedFormState | undefined;
};
type Saved = {
  entries: Array<Omit<Entry, "url"> & { url: string }>;
  index: number;
  document: number;
  isTraversal: boolean;
};

const SESSION_HISTORY = "nativium:history";

function connected(): Host {
  const host = nativeHost();
  if (host == null) throw new Error("the DOM needs a connected host");
  return host;
}

function initialURL(): URL {
  const host = nativeHost();
  return new URL(host?.url ?? host?.baseURL ?? "about:blank");
}

const framed = new WeakSet<(callback: FrameRequestCallback) => number>();

function withoutHash(url: URL): string {
  return url.href.split("#", 1)[0] ?? url.href;
}

export function fireOnWindow(event: Event): void {
  trust(event);
  dispatch(windowTarget, event);
}

function followFragment(url: URL): void {
  const id = decodeURIComponent(url.hash.slice(1));
  const target = id === "" ? null : elementWithId(html, id);
  scrollToFragment(target, id === "" || id === "top");
}

function illegalConstructor(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

const INTERNAL = Symbol("window");

class SessionHistory {
  entries: Array<Entry> = [];
  index = 0;
  document = 0;
  isTraversal = false;

  get current(): Entry {
    return (
      this.entries[this.index] ?? {
        url: initialURL(),
        state: null,
        document: this.document,
        scrollRestoration: "auto",
      }
    );
  }

  get length(): number {
    return this.entries.length;
  }

  get state(): unknown {
    return this.current.state;
  }

  get scrollRestoration(): ScrollRestoration {
    return this.current.scrollRestoration;
  }

  set scrollRestoration(value: string) {
    if (value !== "auto" && value !== "manual") return;
    this.current.scrollRestoration = value;
    this.save();
  }

  add(
    state: unknown,
    url: string | URL | null | undefined,
    isReplace: boolean,
  ): void {
    const prefix = `Failed to execute '${isReplace ? "replaceState" : "pushState"}' on 'History': `;
    const { bytes } = serializeMessage(state, [], prefix, null, "storage");
    const next =
      url == null ? this.current.url : URL.parse(String(url), this.current.url);
    if (next?.origin !== this.current.url.origin)
      throw new DOMException(
        `${prefix}A history state object with URL '${next?.href ?? String(url)}' cannot be created in a document with origin '${this.current.url.origin}' and URL '${this.current.url.href}'.`,
        "SecurityError",
      );
    if (next.href !== this.current.url.href)
      urlChanged(next.href, isReplace ? "replace" : "push");
    this.put(
      {
        url: next,
        state: deserialize(bytes, []),
        document: this.document,
        scrollRestoration: this.current.scrollRestoration,
      },
      isReplace,
    );
  }

  put(entry: Entry, isReplace: boolean): void {
    if (isReplace) this.entries[this.index] = entry;
    else {
      this.entries.splice(this.index + 1, Infinity, entry);
      this.index += 1;
    }
    this.save();
  }

  load(url: URL): void {
    this.document = 1;
    const history = Storage.supported
      ? Storage.session(SESSION_HISTORY).history
      : undefined;
    if (history != null) {
      const { entries, index, document, isTraversal } = deserialize(
        Uint8Array.from(atob(history), (unit) => unit.codePointAt(0) ?? 0),
      ) as Saved;
      this.document = document + 1;
      this.entries = entries.map((entry) => ({
        ...entry,
        url: new URL(entry.url),
      }));
      this.index = index;
      if (this.current.url.href === url.href) {
        this.current.document = this.document;
        if (isTraversal) restoreFormState(this.current.formState);
        this.save();
        return;
      }
    }
    this.put(
      { url, state: null, document: this.document, scrollRestoration: "auto" },
      this.entries.length === 0,
    );
  }

  save(): void {
    const saved: Saved = {
      entries: this.entries.map((entry) => ({ ...entry, url: entry.url.href })),
      index: this.index,
      document: this.document,
      isTraversal: this.isTraversal,
    };
    if (Storage.supported)
      Storage.setSession(
        SESSION_HISTORY,
        "history",
        btoa(fromCodeUnits(serialize(saved))),
      );
  }

  back(): void {
    this.go(-1);
  }

  forward(): void {
    this.go(1);
  }

  go(delta = 0): void {
    if (delta === 0) {
      unload(this.current.url, () => {});
      return;
    }
    setTimeout(() => {
      const index = this.index + delta;
      const target = this.entries[index];
      if (target == null) return;
      if (target.document !== this.document) {
        unload(target.url, () => {
          this.index = index;
          this.isTraversal = true;
          this.save();
        });
        return;
      }
      const previous = this.current.url;
      this.index = index;
      this.save();
      if (previous.href !== target.url.href)
        urlChanged(target.url.href, "traverse");
      fireOnWindow(new PopStateEvent("popstate", { state: target.state }));
      if (
        withoutHash(previous) === withoutHash(target.url) &&
        previous.hash !== target.url.hash
      )
        queueHashChange(previous, target.url);
    }, 0);
  }
}

const session = new SessionHistory();
const histories = slotted<SessionHistory>();

class History {
  constructor(token?: symbol) {
    if (token !== INTERNAL) throw illegalConstructor("History");
    histories.slots.set(this, session);
  }

  get length(): number {
    return histories.slot(this).length;
  }

  get scrollRestoration(): ScrollRestoration {
    return histories.slot(this).scrollRestoration;
  }

  set scrollRestoration(value: string) {
    histories.slot(this).scrollRestoration = value;
  }

  get state(): unknown {
    return histories.slot(this).state;
  }

  back(): void {
    histories.slot(this).back();
  }

  forward(): void {
    histories.slot(this).forward();
  }

  go(delta = 0): void {
    histories.slot(this).go(delta);
  }

  pushState(state: unknown, unused: string, url?: string | URL | null): void {
    histories.slot(this).add(state, url, false);
    void unused;
  }

  replaceState(
    state: unknown,
    unused: string,
    url?: string | URL | null,
  ): void {
    histories.slot(this).add(state, url, true);
    void unused;
  }
}

idl(History);

const history = new History(INTERNAL);

function queueHashChange(oldURL: URL, newURL: URL): void {
  setTimeout(() => {
    fireOnWindow(
      new HashChangeEvent("hashchange", {
        oldURL: oldURL.href,
        newURL: newURL.href,
      }),
    );
  }, 0);
}

function unload(url: URL, commit: () => void): void {
  fireOnWindow(new Event("beforeunload", { cancelable: true }));
  session.current.formState = saveFormState();
  commit();
  fireOnWindow(new PageTransitionEvent("pagehide", { persisted: false }));
  connected().reload?.(url.href);
}

function navigate(href: string, isReplace: boolean): void {
  const current = session.current.url;
  const next = new URL(href, current);
  if (next.origin !== current.origin) {
    connected().openURL?.(next.href);
    return;
  }
  if (withoutHash(next) === withoutHash(current) && next.hash !== "") {
    session.add(null, next, isReplace);
    followFragment(next);
    fireOnWindow(new PopStateEvent("popstate", { state: null }));
    if (next.hash !== current.hash) queueHashChange(current, next);
    return;
  }
  unload(next, () => {
    session.put(
      { url: next, state: null, document: 0, scrollRestoration: "auto" },
      isReplace,
    );
  });
}

function navigateTo(edit: (url: URL) => void): void {
  const next = new URL(session.current.url);
  edit(next);
  navigate(next.href, false);
}

const LOCATION_MEMBERS: PropertyDescriptorMap =
  Object.getOwnPropertyDescriptors({
    get ancestorOrigins(): Array<string> {
      return [];
    },
    get href(): string {
      return session.current.url.href;
    },
    set href(value: string) {
      navigate(value, false);
    },
    get origin(): string {
      return session.current.url.origin;
    },
    get protocol(): string {
      return session.current.url.protocol;
    },
    set protocol(value: string) {
      navigateTo((url) => {
        url.protocol = value;
      });
    },
    get host(): string {
      return session.current.url.host;
    },
    set host(value: string) {
      navigateTo((url) => {
        url.host = value;
      });
    },
    get hostname(): string {
      return session.current.url.hostname;
    },
    set hostname(value: string) {
      navigateTo((url) => {
        url.hostname = value;
      });
    },
    get port(): string {
      return session.current.url.port;
    },
    set port(value: string) {
      navigateTo((url) => {
        url.port = value;
      });
    },
    get pathname(): string {
      return session.current.url.pathname;
    },
    set pathname(value: string) {
      navigateTo((url) => {
        url.pathname = value;
      });
    },
    get search(): string {
      return session.current.url.search;
    },
    set search(value: string) {
      navigateTo((url) => {
        url.search = value;
      });
    },
    get hash(): string {
      return session.current.url.hash;
    },
    set hash(value: string) {
      navigateTo((url) => {
        url.hash = value;
      });
    },
    assign(url: string | URL): void {
      navigate(String(url), false);
    },
    reload(): void {
      session.go(0);
    },
    replace(url: string | URL): void {
      navigate(String(url), true);
    },
    toString(): string {
      return session.current.url.href;
    },
  });

for (const descriptor of Object.values(LOCATION_MEMBERS)) {
  descriptor.configurable = false;
  if ("value" in descriptor) descriptor.writable = false;
}

class Location {
  constructor(token?: symbol) {
    if (token !== INTERNAL) throw illegalConstructor("Location");
    Object.defineProperties(this, {
      valueOf: { value: Reflect.get(Object.prototype, "valueOf") as unknown },
      ...LOCATION_MEMBERS,
      [Symbol.toPrimitive]: { value: undefined },
    });
  }
}

idl(Location);

const location = new Location(INTERNAL) as Location & {
  href: string;
  origin: string;
};

const reporting = { isActive: false };

function logUncaught(error: unknown): void {
  const log: unknown = Reflect.get(console, "error");
  if (typeof log === "function")
    Reflect.apply(log, console, ["Uncaught", error]);
}

function reportError(error: unknown): void {
  if (reporting.isActive) {
    logUncaught(error);
    return;
  }
  reporting.isActive = true;
  try {
    const event = uncaughtEvent(error, location.href);
    fireOnWindow(event);
    if (!event.defaultPrevented) logUncaught(error);
  } finally {
    reporting.isActive = false;
  }
}

const WHOLE_VIEWPORT = 0xff_ff_ff_ff;
const mediaQueries = slotted<{
  media: string;
  matches: boolean;
  scope: number;
}>();

class MediaQueryList extends EventTarget {
  declare onchange: ((event: Event) => void) | null;

  constructor(token?: symbol, media = "", scope = WHOLE_VIEWPORT) {
    super();
    if (token !== INTERNAL) throw illegalConstructor("MediaQueryList");
    mediaQueries.slots.set(this, {
      media,
      matches: doesMediaMatch(media, scope),
      scope,
    });
  }

  get media(): string {
    return mediaQueries.slot(this).media;
  }

  get matches(): boolean {
    return mediaQueries.slot(this).matches;
  }

  addListener(listener: ((event: Event) => void) | null): void {
    if (listener != null) this.addEventListener("change", listener);
  }

  removeListener(listener: ((event: Event) => void) | null): void {
    if (listener != null) this.removeEventListener("change", listener);
  }
}

withEventHandlers(MediaQueryList, ["change"]);
idl(MediaQueryList);

function doesMediaMatch(media: string, scope: number): boolean {
  return nativeHost()?.mediaMatches?.(media, scope) ?? false;
}

const mediaLists = new Set<WeakRef<MediaQueryList>>();

export function matchMediaIn(
  media: string,
  scope = WHOLE_VIEWPORT,
): MediaQueryList {
  const list = new MediaQueryList(INTERNAL, media, scope);
  mediaLists.add(new WeakRef(list));
  return list;
}

const screenScale: { value: number | null } = { value: null };
const lastOrientation = { angle: 0 };
export const WINDOW_EVENTS =
  "abort afterprint animationcancel animationend animationiteration animationstart appinstalled auxclick beforeinput beforeinstallprompt beforematch beforeprint beforetoggle beforeunload beforexrselect blur cancel canplay canplaythrough change click close command contentvisibilityautostatechange contextlost contextmenu contextrestored cuechange dblclick devicemotion deviceorientation deviceorientationabsolute drag dragend dragenter dragleave dragover dragstart drop durationchange emptied ended error focus formdata gamepadconnected gamepaddisconnected gotpointercapture hashchange input installresult invalid keydown keypress keyup languagechange load loadeddata loadedmetadata loadstart lostpointercapture message messageerror mousedown mouseenter mouseleave mousemove mouseout mouseover mouseup mousewheel offline online orientationchange pagehide pagereveal pageshow pageswap pause play playing pointercancel pointerdown pointerenter pointerleave pointermove pointerout pointerover pointerrawupdate pointerup popstate progress ratechange rejectionhandled reset resize scroll scrollend scrollsnapchange scrollsnapchanging search securitypolicyviolation seeked seeking select selectionchange selectstart slotchange stalled storage submit suspend timeupdate toggle touchcancel touchend touchmove touchstart transitioncancel transitionend transitionrun transitionstart unhandledrejection unload volumechange waiting webkitanimationend webkitanimationiteration webkitanimationstart webkittransitionend wheel";

function orientation(): number {
  const angle = orientationAngle();
  return angle === 270 ? -90 : angle;
}

const navigators = slotted<Record<string, unknown>>();

function updateNavigator(changes: Record<string, unknown>, type: string): void {
  const fields = navigators.slot(Reflect.get(globalThis, "navigator"));
  if (
    Object.entries(changes).every(
      ([key, value]) => JSON.stringify(fields[key]) === JSON.stringify(value),
    )
  )
    return;
  Object.assign(fields, changes);
  fireOnWindow(new Event(type));
}

System.on("online", (isOnline) => {
  updateNavigator({ onLine: isOnline }, isOnline ? "online" : "offline");
});

System.on("languages", (list) => {
  if (list.length === 0) return;
  updateNavigator(
    { language: list[0], languages: Object.freeze([...list]) },
    "languagechange",
  );
});

System.on("scaled", (scale) => {
  screenScale.value = scale > 0 ? scale : 1;
  refreshMedia();
});

function refreshMedia(): void {
  for (const reference of mediaLists) {
    const list = reference.deref();
    if (list == null) {
      mediaLists.delete(reference);
      continue;
    }
    const query = mediaQueries.slot(list);
    const isMatches = doesMediaMatch(query.media, query.scope);
    if (isMatches === query.matches) continue;
    query.matches = isMatches;
    list.dispatchEvent(
      new MediaQueryListEvent("change", {
        matches: isMatches,
        media: query.media,
      }),
    );
  }
}

const sizes = slotted<{ inlineSize: number; blockSize: number }>();

class ResizeObserverSize {
  constructor(token?: symbol, inlineSize = 0, blockSize = 0) {
    if (token !== INTERNAL) throw illegalConstructor("ResizeObserverSize");
    sizes.slots.set(this, { inlineSize, blockSize });
  }

  get inlineSize(): number {
    return sizes.slot(this).inlineSize;
  }

  get blockSize(): number {
    return sizes.slot(this).blockSize;
  }
}

idl(ResizeObserverSize);

const resizeEntries = slotted<{
  target: SNElement;
  contentRect: DOMRectReadOnly;
  boxSize: ReadonlyArray<ResizeObserverSize>;
}>();

class ResizeObserverEntry {
  constructor(token?: symbol, target?: SNElement) {
    if (token !== INTERNAL || target == null)
      throw illegalConstructor("ResizeObserverEntry");
    const rect = target.getBoundingClientRect();
    resizeEntries.slots.set(this, {
      target,
      contentRect: new DOMRectReadOnly(0, 0, rect.width, rect.height),
      boxSize: Object.freeze([
        new ResizeObserverSize(INTERNAL, rect.width, rect.height),
      ]),
    });
  }

  get target(): SNElement {
    return resizeEntries.slot(this).target;
  }

  get contentRect(): DOMRectReadOnly {
    return resizeEntries.slot(this).contentRect;
  }

  get contentBoxSize(): ReadonlyArray<ResizeObserverSize> {
    return resizeEntries.slot(this).boxSize;
  }

  get borderBoxSize(): ReadonlyArray<ResizeObserverSize> {
    return resizeEntries.slot(this).boxSize;
  }

  get devicePixelContentBoxSize(): ReadonlyArray<ResizeObserverSize> {
    return resizeEntries.slot(this).boxSize;
  }
}

idl(ResizeObserverEntry);

type ResizeCallback = (
  entries: Array<ResizeObserverEntry>,
  observer: ResizeObserver,
) => void;

const resizeObservers = new Set<ResizeObserver>();
const resizes = slotted<{
  callback: ResizeCallback;
  sizes: Map<SNElement, string | null>;
}>();

function checkResize(observer: ResizeObserver): void {
  const slot = resizes.slot(observer);
  const entries: Array<ResizeObserverEntry> = [];
  for (const [target, previous] of slot.sizes) {
    const rect = target.getBoundingClientRect();
    const key = `${rect.width}x${rect.height}`;
    if (key === previous) continue;
    slot.sizes.set(target, key);
    entries.push(new ResizeObserverEntry(INTERNAL, target));
  }
  if (entries.length > 0) slot.callback(entries, observer);
}

class ResizeObserver {
  constructor(callback: ResizeCallback) {
    resizes.slots.set(this, { callback, sizes: new Map() });
  }

  disconnect(): void {
    resizes.slot(this).sizes.clear();
    resizeObservers.delete(this);
  }

  observe(target: SNElement): void {
    const { sizes: observed } = resizes.slot(this);
    if (!observed.has(target)) observed.set(target, null);
    resizeObservers.add(this);
    queueMicrotask(() => {
      checkResize(this);
    });
  }

  unobserve(target: SNElement): void {
    resizes.slot(this).sizes.delete(target);
  }
}

idl(ResizeObserver);

const rendering = { isQueued: false };

onLayout(() => {
  if (rendering.isQueued) return;
  rendering.isQueued = true;
  queueMicrotask(() => {
    rendering.isQueued = false;
    refreshMedia();
    for (const observer of resizeObservers) checkResize(observer);
  });
});

const HIGHLIGHTED = ["color", "background-color"];
const GENERATED_PSEUDOS = [
  "::before",
  "::after",
  "::marker",
  "::backdrop",
  "::first-letter",
];
const LEGACY_PSEUDOS = new Set(["::before", "::after", "::first-letter"]);

export function getComputedStyle(
  element: SNElement,
  pseudo?: string | null,
): ReturnType<typeof computedStyle> {
  const lowered = pseudo?.toLowerCase() ?? "";
  const isSelection = lowered === "::selection";
  const tag =
    lowered === "::permission-icon" && slots(element).tag === "geolocation"
      ? "::before"
      : GENERATED_PSEUDOS.find(
          (candidate) =>
            lowered === candidate ||
            (LEGACY_PSEUDOS.has(candidate) && lowered === candidate.slice(1)),
        );
  return computedStyle((name) => {
    flush();
    const slot = HIGHLIGHTED.indexOf(name);
    if (isSelection && slot !== -1) {
      const result = nativeHost()?.text?.(
        JSON.stringify({ op: "highlight", node: slots(element).nodeId }),
      );
      const colors =
        result == null ? null : (JSON.parse(result) as Array<string> | null);
      return colors?.[slot] ?? null;
    }
    const node = tag == null ? null : pseudoNodeOf(element, tag);
    const property = tag != null && node == null ? `${tag} ${name}` : name;
    return (
      nativeHost()?.computed?.(node ?? slots(element).nodeId, property) ?? null
    );
  });
}

function interfaceGlobals(): Record<string, unknown> {
  return {
    ...Object.fromEntries(interfaces.byName),
    Node: SNNode,
    CharacterData: SNCharacterData,
    Text: SNText,
    Comment: SNComment,
    DocumentFragment: SNFragment,
    Document: SNDocument,
    HTMLDocument,
    ...methodGlobals(),
    SVGAnimatedString,
    ShadowRoot: SNShadowRoot,
    CaretPosition,
    DOMStringMap,
    DOMTokenList,
    ...xmlGlobals,
    FileList,
    PermissionsPolicy,
  };
}

function scrollPosition(axis: "x" | "y"): number {
  flush();
  return slots(html).scrollPosition[axis];
}

const keyboard = { inset: 0 };

class VisualViewport extends EventTarget {
  declare onresize: ((event: Event) => void) | null;
  declare onscroll: ((event: Event) => void) | null;
  declare onscrollend: ((event: Event) => void) | null;

  constructor(token?: symbol) {
    super();
    if (token !== INTERNAL) throw illegalConstructor("VisualViewport");
  }

  get offsetLeft(): number {
    return 0;
  }

  get offsetTop(): number {
    return 0;
  }

  get pageLeft(): number {
    return scrollPosition("x");
  }

  get pageTop(): number {
    return scrollPosition("y");
  }

  get width(): number {
    return nativeHost()?.viewport?.()[0] ?? 0;
  }

  get height(): number {
    return Math.max(0, (nativeHost()?.viewport?.()[1] ?? 0) - keyboard.inset);
  }

  get scale(): number {
    return 1;
  }
}

withEventHandlers(VisualViewport, ["resize", "scroll", "scrollend"]);
idl(VisualViewport);

const visualViewport = new VisualViewport(INTERNAL);

export function hasHistoryEntry(delta: number): boolean {
  return session.entries[session.index + delta] != null;
}

export function keyboardChanged(inset: number): void {
  if (inset === keyboard.inset) return;
  keyboard.inset = inset;
  keyboardMoved(inset);
  const event = new Event("resize");
  trust(event);
  dispatch(visualViewport, event);
}

export function viewportResized(): void {
  if (didOrientationChange()) orientationChanged();
  const angle = orientation();
  if (angle !== lastOrientation.angle) {
    lastOrientation.angle = angle;
    fireOnWindow(new Event("orientationchange"));
  }
  fireOnWindow(new Event("resize"));
  const event = new Event("resize");
  trust(event);
  dispatch(visualViewport, event);
}

function windowScroll(
  x: number | { left?: number; top?: number; behavior?: string } = {},
  y = 0,
): void {
  html.scrollTo(x, y);
}

function navigatorMember(key: string, value: unknown): PropertyDescriptor {
  if (typeof value !== "function") {
    const get = function (this: object): unknown {
      return navigators.slot(this)[key];
    };
    Object.defineProperty(get, "name", { value: `get ${key}` });
    return { get, enumerable: true, configurable: true };
  }
  const method = function (this: object, ...args: Array<unknown>): unknown {
    navigators.slot(this);
    return Reflect.apply(
      value as (...values: Array<unknown>) => unknown,
      this,
      args,
    );
  };
  Object.defineProperty(method, "name", { value: key });
  return {
    value: method,
    writable: true,
    enumerable: true,
    configurable: true,
  };
}

function systemVersion(): Partial<DeviceSystem> {
  const { os, browser, model } = System.version();
  return {
    ...(os != null && { os }),
    ...(browser != null && { browser }),
    model,
  };
}

function navigatorFields(kind: Profile): Record<string, unknown> {
  let identity: BrowserIdentity | null = null;
  let data: NavigatorUAData | null = null;
  const current = (): BrowserIdentity => {
    identity ??= browserIdentity(kind, {
      ...DEVICE_SYSTEMS[kind],
      ...(System.supported && systemVersion()),
    });
    return identity;
  };
  setIdentitySource(current);
  const fields: Record<string, unknown> = {
    appCodeName: "Mozilla",
    appName: "Netscape",
    product: "Gecko",
    productSub: "20030107",
    vendorSub: "",
    ...(kind === "ios" && { standalone: false }),
  };
  const lazy = (key: string, read: () => unknown): void => {
    Object.defineProperty(fields, key, {
      get: read,
      enumerable: true,
      configurable: true,
    });
  };
  lazy("userAgent", () => current().userAgent);
  lazy("appVersion", () => current().appVersion);
  lazy("platform", () => current().platform);
  lazy("vendor", () => current().vendor);
  if (kind === "android")
    lazy("userAgentData", () => {
      const { hints } = current();
      if (hints != null) data ??= navigatorUAData(hints);
      return data;
    });
  return fields;
}

function navigatorGPU(
  host: Host | null | undefined,
  kind: Profile,
): Record<string, unknown> {
  const load = host?.webgpu;
  if (load == null) return {};
  const fields = {};
  Object.defineProperty(fields, "gpu", {
    get: () => {
      const webgpu = part("webgpu");
      const native = load();
      if (native != null) webgpu.setHost(native);
      return webgpu.gpu(kind === "android" ? "rgba8unorm" : "bgra8unorm");
    },
    enumerable: true,
    configurable: true,
  });
  return fields;
}

class Navigator {
  constructor(token?: symbol, fields: Record<string, unknown> = {}) {
    if (token !== INTERNAL) throw illegalConstructor("Navigator");
    navigators.slots.set(this, fields);
    for (const key of Object.getOwnPropertyNames(Navigator.prototype))
      if (key !== "constructor" && !Object.hasOwn(fields, key))
        Reflect.deleteProperty(Navigator.prototype, key);
    const descriptors = Object.entries(
      Object.getOwnPropertyDescriptors(fields),
    );
    for (const [key, descriptor] of descriptors)
      Object.defineProperty(
        Navigator.prototype,
        key,
        navigatorMember(key, descriptor.value),
      );
  }
}

idl(Navigator);

class Screen extends EventTarget {
  constructor(token?: symbol) {
    super();
    if (token !== INTERNAL) throw illegalConstructor("Screen");
  }

  get width(): number {
    return nativeHost()?.viewport?.()[0] ?? 0;
  }

  get height(): number {
    return nativeHost()?.viewport?.()[1] ?? 0;
  }

  get orientation(): ScreenOrientation {
    return screenOrientation();
  }
}

idl(Screen);

export function windowInterface(
  documentOf: () => SNDocument,
): typeof EventTarget {
  class Window extends EventTarget {
    constructor(token?: symbol) {
      super();
      if (token !== INTERNAL) throw illegalConstructor("Window");
    }
  }
  idl(Window, { TEMPORARY: 0, PERSISTENT: 1 });
  Object.setPrototypeOf(
    Window.prototype,
    windowProperties(EventTarget.prototype, documentOf),
  );
  return Window;
}

const Window = windowInterface(() => document);

function installStorageManager(): { storage?: StorageManager } {
  const store = hostDataStore(location.origin);
  if (store == null) return {};
  Object.defineProperty(globalThis, "StorageManager", {
    value: StorageManager,
    writable: true,
    configurable: true,
  });
  return { storage: createStorageManager(store) };
}

function paintLevel(): number {
  const { body } = document;
  if (body.firstChild == null) return 0;
  return (body.textContent ?? "").trim() !== "" ||
    body.querySelector("img, svg, canvas, video") != null
    ? 2
    : 1;
}

export function installWindow(): void {
  const host = nativeHost();
  session.load(initialURL());
  installFrames();
  installNamedProperties();
  if (Object.getPrototypeOf(globalThis) !== Window.prototype)
    Object.setPrototypeOf(globalThis, Window.prototype);
  Reflect.deleteProperty(globalThis, Symbol.toStringTag);
  exposeMemory(Reflect.get(globalThis, "console"));
  installCanvas();
  installMedia();
  installReferrerPolicy();
  installScripts();
  installCrossOriginIsolated();
  const define = (name: string, value: unknown): void => {
    markPlatform(name, value);
    Object.defineProperty(globalThis, name, {
      value,
      writable: true,
      configurable: true,
    });
  };
  const getter = (name: string, get: () => unknown): void => {
    Object.defineProperty(globalThis, name, { get, configurable: true });
  };
  for (const name of ["window", "self", "parent", "top"])
    define(name, globalThis);
  define("frameElement", null);
  for (const [name, get] of [
    ["frames", (): unknown => globalThis],
    ["length", (): unknown => childFrames(document).length],
  ] as const)
    Object.defineProperty(globalThis, name, {
      get,
      set: (value: unknown) => {
        Object.defineProperty(globalThis, name, {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      },
      enumerable: true,
      configurable: true,
    });
  Object.defineProperty(globalThis, "event", {
    get: () => currentEvent.value,
    set: (value: unknown) => {
      Object.defineProperty(globalThis, "event", {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperties(globalThis, {
    ...handlerDescriptors(WINDOW_EVENTS),
    onunload: {
      get: () => null,
      set: () => {},
      enumerable: true,
      configurable: true,
    },
  });
  didOrientationChange();
  lastOrientation.angle = orientation();
  getter("orientation", orientation);
  define("document", document);
  define("location", location);
  define("history", history);
  const languages = Object.freeze(
    host?.languages != null && host.languages.length > 0
      ? [...host.languages]
      : ["en-US"],
  );
  const kind = profile();
  if (kind === "android") define("NavigatorUAData", NavigatorUAData);
  else Reflect.deleteProperty(globalThis, "NavigatorUAData");
  const fields = Object.assign(navigatorFields(kind), {
    language: languages[0],
    languages,
    onLine: !System.supported || System.isOnline(),
    cookieEnabled: true,
    maxTouchPoints: 5,
    hardwareConcurrency: host?.hardwareConcurrency ?? 1,
    locks: lockManager,
    webdriver: false,
    userActivation,
    ...installSharing(() => location.href),
    ...(Clipboard.supported &&
      installClipboard({
        profile,
        hasFocus: () => document.hasFocus(),
        baseURL: () => document.baseURI,
        stage: stagedHtml,
      })),
    ...installStorageManager(),
    ...installPermissions(),
    ...navigatorGamepad(),
  });
  Object.defineProperties(fields, {
    ...Object.getOwnPropertyDescriptors(installDevice()),
    ...Object.getOwnPropertyDescriptors(installGeolocation()),
    ...Object.getOwnPropertyDescriptors(installContacts()),
    ...Object.getOwnPropertyDescriptors(installMediaSession()),
    ...Object.getOwnPropertyDescriptors(navigatorGPU(host, kind)),
  });
  define("navigator", new Navigator(INTERNAL, fields));
  define("screen", new Screen(INTERNAL));
  Object.defineProperty(globalThis, "devicePixelRatio", {
    get: () => {
      screenScale.value ??= (System.supported && System.scale()) || null;
      return screenScale.value ?? 1;
    },
    set: (value: unknown) => {
      define("devicePixelRatio", value);
    },
    configurable: true,
  });
  if (!("requestAnimationFrame" in globalThis)) {
    define("requestAnimationFrame", (callback: (time: number) => void) =>
      setTimeout(() => {
        callback(rawTime());
      }, 16),
    );
    define("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) => {
      clearTimeout(handle);
    });
  }
  const frame = requestAnimationFrame;
  if (!framed.has(frame)) {
    const startingFrame = (callback: FrameRequestCallback): number =>
      frame((time) => {
        const run = (): void => {
          runScript("FrameRequestCallback", "user-callback", callback, [
            relativeTime(time),
          ]);
        };
        if (didBeginFrame()) queueMicrotask(run);
        else run();
      });
    framed.add(startingFrame);
    define("requestAnimationFrame", startingFrame);
  }
  const request = requestAnimationFrame;
  installWindowPerformance({
    request: (callback) => request(callback),
    state: paintLevel,
  });
  installRenderTiming({ element: elementById, nextNode: nextNodeId });
  const stopPaint = onFlush(() => {
    if (!shouldWatchPaint()) stopPaint();
  });
  const matchMedia = (media: string): MediaQueryList => matchMediaIn(media);
  define("matchMedia", matchMedia);
  define("getComputedStyle", getComputedStyle);
  define("getSelection", () => selection);
  define("Selection", Selection);
  define("Range", Range);
  define("ResizeObserver", ResizeObserver);
  define("ResizeObserverEntry", ResizeObserverEntry);
  define("ResizeObserverSize", ResizeObserverSize);
  define("MutationObserver", MutationObserver);
  define("MutationRecord", MutationRecord);
  define("MediaQueryList", MediaQueryList);
  define("MediaQueryListEvent", MediaQueryListEvent);
  define("Navigator", Navigator);
  define("Screen", Screen);
  define("Location", Location);
  define("History", History);
  define("scrollTo", windowScroll);
  define("scroll", windowScroll);
  define(
    "scrollBy",
    (x: number | { left?: number; top?: number } = {}, y = 0) => {
      html.scrollBy(x, y);
    },
  );
  define("reportError", reportError);
  define("postMessage", postMessage);
  define("open", (url: string) => {
    connected().openURL?.(new URL(url, location.href).href);
    return null;
  });
  for (const [name, axis] of [
    ["scrollX", "x"],
    ["pageXOffset", "x"],
    ["scrollY", "y"],
    ["pageYOffset", "y"],
  ] as const)
    getter(name, () => scrollPosition(axis));
  for (const [name, index] of [
    ["innerWidth", 0],
    ["outerWidth", 0],
    ["innerHeight", 1],
    ["outerHeight", 1],
  ] as const)
    getter(name, () => nativeHost()?.viewport?.()[index] ?? 0);
  define("visualViewport", visualViewport);
  define("VisualViewport", VisualViewport);
  for (const root of [windowTarget, document, html, document.body])
    makePassiveByDefault(root);
  const globals = {
    Window,
    ...interfaceGlobals(),
    Event,
    CustomEvent,
    UIEvent,
    MouseEvent,
    WheelEvent,
    DragEvent,
    CompositionEvent,
    PromiseRejectionEvent,
    StorageEvent,
    PointerEvent,
    Touch,
    TouchEvent,
    TouchList,
    KeyboardEvent,
    FocusEvent,
    InputEvent,
    SnapEvent,
    SubmitEvent,
    FormDataEvent,
    ValidityState,
    PopStateEvent,
    HashChangeEvent,
    PageTransitionEvent,
    ErrorEvent,
    EventTarget,
    ToggleEvent,
    ContentVisibilityAutoStateChangeEvent,
    UserActivation,
    ...canvasWindowGlobals,
    ...mediaWindowGlobals,
    ClipboardEvent,
    ClipboardItem,
    DataTransfer,
    DataTransferItem,
    DataTransferItemList,
    ...installAnimations(),
    ...installFonts(),
    ...installStyleSheets(),
    ...installTraversal(),
    ...installCustomElements(),
    ...installDialogs(),
    ...installCollections(),
    ...installStyleMaps((element) => getComputedStyle(element)),
    ...installSvg(),
    ...deviceInterfaces(),
    ...installSensors(windowTarget, watchWindowListeners),
    ...geolocationInterfaces(),
    ...contactsInterfaces(),
    ...mediaSessionInterfaces,
    ...installGamepad(windowTarget, watchWindowListeners),
  };
  for (const [name, value] of Object.entries(globals)) define(name, value);
  exposeInterfaces();
  if (host == null) return;
  host.back = () => {
    if (didRequestClose()) return true;
    if (session.index === 0) return false;
    session.back();
    return true;
  };
  host.keyboard = keyboardChanged;
  host.resized = viewportResized;
  setPermissionControls(host.permissions ?? null);
  host.visibility = (isHidden) => {
    sensorsVisibility(isHidden);
    gamepadVisibility(isHidden);
    geolocationVisibility(isHidden);
    if (isHidden) releaseWakeLocks();
    else permissionsChanged(null);
    slots(document).visibilityState = isHidden ? "hidden" : "visible";
    visibilityChanged(isHidden ? "hidden" : "visible");
    const event = new Event("visibilitychange", { bubbles: true });
    trust(event);
    dispatch(document, event);
    fireOnWindow(
      new PageTransitionEvent(isHidden ? "pagehide" : "pageshow", {
        persisted: true,
      }),
    );
  };
}
