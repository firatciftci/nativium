import type { Host } from "#host";
import type { Profile } from "#profile";
import type { SNElement } from "#renderer";
import type { ScreenOrientation } from "#web/device";
import type { Parts } from "#web/parts";
import type { BrowserIdentity, DeviceSystem } from "#web/user-agent";
import { hasFamily } from "#native/linked";
import { permissionsChanged, setPermissionControls } from "#native/permissions";
import { installUpdates } from "#native/updates";
import { profile } from "#profile";
import {
  beforeFlush,
  bodyOf,
  canRequestClose,
  didBeginFrame,
  didRequestClose,
  document,
  documentURL,
  elementById,
  flush,
  frameHostOf,
  frameRootOf,
  handlerDescriptors,
  html,
  HTMLDocument,
  inNextFrame,
  interfaces,
  keyboardMoved,
  nativeHost,
  navigationHooks,
  nextNodeId,
  onFlush,
  onLayout,
  ownerOf,
  pseudoNodeOf,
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
  viewportState,
} from "#renderer";
import {
  audioSessionInterfaces,
  installAudioSession,
} from "#web/audio-session";
import { callbackRealms, held } from "#web/callback-realms";
import {
  ClipboardEvent,
  Clipboard as ClipboardInterface,
  ClipboardItem,
  DataTransfer,
  DataTransferItem,
  DataTransferItemList,
  DragEvent,
  installClipboard,
} from "#web/clipboard";
import Clipboard from "#web/clipboard.native";
import { markPlatform } from "#web/clone";
import { exposeMemory } from "#web/console";
import { installCookieStore } from "#web/cookie-store";
import { createStorageManager, StorageManager } from "#web/data-store";
import { defineFrom } from "#web/define";
import {
  deviceInterfaces,
  didOrientationChange,
  installDevice,
  orientationAngle,
  orientationChanged,
  releaseWakeLocks,
  screenOrientation,
} from "#web/device";
import { dialogs, installDialogHost } from "#web/dialogs";
import { DOMStringList } from "#web/dom-string-list";
import {
  BeforeUnloadEvent,
  CompositionEvent,
  ContentVisibilityAutoStateChangeEvent,
  currentEvent,
  CustomEvent,
  dispatch,
  ErrorEvent,
  Event,
  EventTarget,
  FocusEvent,
  FormDataEvent,
  HashChangeEvent,
  InputEvent,
  keepWhileListening,
  KeyboardEvent,
  LISTENER_CHANGED,
  MediaQueryListEvent,
  MessageEvent,
  MouseEvent,
  PageTransitionEvent,
  PointerEvent,
  PopStateEvent,
  PromiseRejectionEvent,
  setPassiveRoots,
  SnapEvent,
  SubmitEvent,
  TextEvent,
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
import { installFileSystem } from "#web/file-system";
import { FileList } from "#web/form-data";
import {
  gamepadVisibility,
  installGamepad,
  navigatorGamepad,
} from "#web/gamepad";
import { DOMRectReadOnly } from "#web/geometry";
import { exposeInterfaces, idl, replaceable, slotted } from "#web/idl";
import { installCrossOriginIsolated } from "#web/isolation";
import { installLaunch } from "#web/launch";
import { lockManager } from "#web/locks";
import {
  installMediaSession,
  mediaSessionInterfaces,
} from "#web/media-session";
import { tellWorkers } from "#web/messaging";
import { hasPart } from "#web/part-loader";
import { isPartLoaded, part } from "#web/parts";
import {
  installWindowPerformance,
  rawTime,
  relativeTime,
  shouldWatchPaint,
  visibilityChanged,
} from "#web/performance";
import { installPermissions } from "#web/permissions";
import {
  gatePrerender,
  installPrerender,
  isPrerendering,
  whenActivated,
} from "#web/prerender";
import { installRenderTiming, runScript } from "#web/rendering";
import { reportingGlobals } from "#web/reporting";
import { installSensors, sensorsVisibility } from "#web/sensors";
import {
  installServiceWorkers,
  serviceWorkerInterfaces,
} from "#web/service-workers";
import { installSharing } from "#web/share";
import { SharedWorker } from "#web/shared-worker";
import { hostDataStore, StorageEvent } from "#web/storage";
import System from "#web/system.native";
import {
  browserIdentity,
  DEVICE_SYSTEMS,
  deviceMemory,
  NavigatorUAData,
  navigatorUAData,
  setIdentitySource,
} from "#web/user-agent";
import { installWebAssembly } from "#web/wasm-global";
import { installAnimations } from "./animation.ts";
import { canvasWindowGlobals, installCanvas } from "./canvas.ts";
import { stagedHtml } from "./clipboard-html.ts";
import { installCollections } from "./collections.ts";
import {
  canLoad,
  installPolicies,
  SecurityPolicyViolationEvent,
} from "./csp.ts";
import { installCustomElements } from "./custom-elements.ts";
import { installDialogs } from "./dialog.ts";
import { PermissionsPolicy } from "./document-members.ts";
import { methodGlobals } from "./documents.ts";
import { installFonts } from "./fonts.ts";
import { frameHold } from "./frame-hold.ts";
import { childFrames, installFrames, postMessage } from "./frame.ts";
import { installIdleCallbacks } from "./idle.ts";
import { windowDocument, windowLocation } from "./location-holder.ts";
import { installMedia, mediaWindowGlobals } from "./media.ts";
import { MutationObserver, MutationRecord } from "./mutation.ts";
import {
  installNamedProperties,
  windowProperties,
} from "./named-properties.ts";
import {
  didNavigateBack,
  hasHistoryEntry,
  hasLeftPage,
  history,
  History,
  historyStep,
  installNavigation,
  Location,
  location,
  navigation,
  navigationGlobals,
  persistPageState,
} from "./navigation.ts";
import {
  keyboardGeometry,
  MimeType,
  MimeTypeArray,
  navigatorMembers,
  Plugin,
  PluginArray,
  resetVirtualKeyboard,
  VirtualKeyboard,
} from "./navigator-members.ts";
import { openWindow } from "./popup.ts";
import { onPrintMedia, printDocument } from "./print.ts";
import { installReferrerPolicy } from "./referrer.ts";
import { installScripts } from "./script.ts";
import { CaretPosition, Range, Selection } from "./selection.ts";
import { installSmil } from "./smil.ts";
import { installStorageEvents } from "./storage-events.ts";
import { DOMStringMap } from "./string-map.ts";
import { installStyleMaps } from "./style-map.ts";
import { computedStyle } from "./style.ts";
import { installStyleSheets } from "./stylesheet.ts";
import "#web/window-parts";
import "./inline-handlers.ts";
import { installSvg } from "./svg-dom.ts";
import { DOMTokenList } from "./token-list.ts";
import { installTraversal } from "./traversal.ts";
import { ValidityState } from "./validity-state.ts";
import {
  BarProp,
  CrashReportContext,
  External,
  installAliases,
  installWindowMembers,
} from "./window-members.ts";
import {
  fireOnWindow,
  watchWindowListeners,
  windowTarget,
} from "./window-target.ts";
import { xmlGlobals } from "./xml.ts";

const framed = new WeakSet<(callback: FrameRequestCallback) => number>();

function illegalConstructor(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

const INTERNAL = Symbol("window");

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
  owner: SNDocument | undefined;
}>();

class MediaQueryList extends EventTarget {
  declare onchange: ((event: Event) => void) | null;

  constructor(token?: symbol, media = "", owner?: SNDocument) {
    super();
    if (token !== INTERNAL) throw illegalConstructor("MediaQueryList");
    mediaQueries.slots.set(this, {
      media,
      matches: doesMediaMatch(media, owner),
      owner,
    });
  }

  override [LISTENER_CHANGED](type: string): void {
    if (type !== "change") return;
    const { owner } = mediaQueries.slot(this);
    if (!isFrameGone(owner))
      keepWhileListening(owner ?? globalThis, this, type);
  }

  get media(): string {
    return mediaQueries.slot(this).media;
  }

  get matches(): boolean {
    const { media, owner } = mediaQueries.slot(this);
    return doesMediaMatch(media, owner);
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

function isFrameGone(owner: SNDocument | undefined): boolean {
  return owner != null && frameHostOf(owner) == null;
}

function doesMediaMatch(media: string, owner: SNDocument | undefined): boolean {
  if (isFrameGone(owner)) return false;
  if (owner != null) flush();
  const scope = owner == null ? null : frameRootOf(owner);
  return nativeHost()?.mediaMatches?.(media, scope ?? WHOLE_VIEWPORT) ?? false;
}

const mediaLists = new Set<WeakRef<MediaQueryList>>();

export function matchMediaIn(
  media: string,
  owner?: SNDocument,
): MediaQueryList {
  const list = new MediaQueryList(INTERNAL, media, owner);
  mediaLists.add(new WeakRef(list));
  return list;
}

const screenScale: { value: number | null } = { value: null };

function readScale(): number | null {
  screenScale.value ??= (System.supported && System.scale()) || null;
  return screenScale.value;
}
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
  tellWorkers("online", isOnline);
});

System.on("languages", (list) => {
  if (list.length === 0) return;
  updateNavigator(
    { language: list[0], languages: Object.freeze([...list]) },
    "languagechange",
  );
  tellWorkers("languages", [...list]);
});

System.on("scaled", (scale) => {
  screenScale.value = scale > 0 ? scale : 1;
  inNextFrame(refreshMedia);
});

function refreshMedia(): void {
  const changed: Array<[MediaQueryList, string, boolean]> = [];
  for (const reference of mediaLists) {
    const list = reference.deref();
    if (list == null) {
      mediaLists.delete(reference);
      continue;
    }
    const query = mediaQueries.slot(list);
    if (isFrameGone(query.owner)) {
      mediaLists.delete(reference);
      continue;
    }
    const isMatches = doesMediaMatch(query.media, query.owner);
    if (isMatches === query.matches) continue;
    query.matches = isMatches;
    changed.push([list, query.media, isMatches]);
  }
  for (const [list, media, matches] of changed)
    list.dispatchEvent(new MediaQueryListEvent("change", { matches, media }));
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
    resizes.slots.set(this, { callback: held(callback), sizes: new Map() });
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

onPrintMedia(refreshMedia);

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
  "::first-line",
  "::scroll-marker-group",
  "::scroll-marker",
];
const LEGACY_PSEUDOS = new Set([
  "::before",
  "::after",
  "::first-letter",
  "::first-line",
]);

export function getComputedStyle(
  element: SNElement,
  pseudo?: string | null,
): ReturnType<typeof computedStyle> {
  const lowered = pseudo?.toLowerCase() ?? "";
  const highlight = /^::highlight\((.+)\)$/iu.exec(pseudo ?? "")?.[1]?.trim();
  const isSelection = lowered === "::selection" || highlight != null;
  const tag =
    lowered === "::permission-icon" && slots(element).tag === "geolocation"
      ? "::before"
      : lowered.startsWith("::scroll-button(")
        ? lowered.replaceAll(" ", "")
        : lowered.startsWith("::view-transition")
          ? (pseudo ?? "")
              .replaceAll(" ", "")
              .replace(/^::[\w-]+/u, (head) => head.toLowerCase())
          : GENERATED_PSEUDOS.find(
              (candidate) =>
                lowered === candidate ||
                (LEGACY_PSEUDOS.has(candidate) &&
                  lowered === candidate.slice(1)),
            );
  return computedStyle((name) => {
    flush();
    const slot = HIGHLIGHTED.indexOf(name);
    if (isSelection && slot !== -1) {
      const result = nativeHost()?.text?.(
        JSON.stringify({
          op: "highlight",
          node: slots(element).nodeId,
          name: highlight,
        }),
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

function mediaDevicesMember(): object {
  if (!hasFamily("media-capture")) return {};
  return {
    get mediaDevices() {
      return part("capture").getMediaDevices();
    },
  };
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

const keyboard = { inset: 0, reported: 0 };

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

export function resetKeyboard(): void {
  keyboard.inset = 0;
  keyboard.reported = 0;
  resetVirtualKeyboard();
}

export function keyboardChanged(inset: number): void {
  if (inset === keyboard.reported) return;
  keyboard.reported = inset;
  const [width = 0, height = 0] = nativeHost()?.viewport?.() ?? [];
  const mode = viewportState()?.keyboard;
  keyboardMoved(mode === "resizes-content" ? 0 : inset);
  if (mode === "overlays-content") {
    keyboard.inset = 0;
    keyboardGeometry(width, height, inset);
    return;
  }
  if (mode === "resizes-content") {
    keyboard.inset = 0;
    return;
  }
  keyboard.inset = inset;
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
  Object.defineProperties(method, {
    name: { value: key },
    length: { value: Reflect.get(value as object, "length") as number },
  });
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
  if (load == null || !hasFamily("webgpu")) return {};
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

function screenSize(): [number, number] {
  const host = nativeHost();
  const [width = 0, height = 0] = host?.screen?.() ?? host?.viewport?.() ?? [];
  return [width, height];
}

class Screen extends EventTarget {
  declare onchange: ((event: Event) => void) | null;

  constructor(token?: symbol) {
    super();
    if (token !== INTERNAL) throw illegalConstructor("Screen");
  }

  get availWidth(): number {
    return screenSize()[0];
  }

  get availHeight(): number {
    return screenSize()[1];
  }

  get width(): number {
    return screenSize()[0];
  }

  get height(): number {
    return screenSize()[1];
  }

  get colorDepth(): number {
    return 24;
  }

  get pixelDepth(): number {
    return 24;
  }

  get availLeft(): number {
    return 0;
  }

  get availTop(): number {
    return 0;
  }

  get orientation(): ScreenOrientation {
    return screenOrientation();
  }

  get isExtended(): boolean {
    return false;
  }
}

withEventHandlers(Screen, ["change"]);
idl(Screen);

const screen = new Screen(INTERNAL);
const lastScreen = { size: [0, 0] };

export function environmentChanged(isResized: boolean): void {
  if (isResized) viewportResized();
  inNextFrame(refreshMedia);
}

function viewportResized(): void {
  const size = screenSize();
  if (size.some((value, index) => value !== lastScreen.size[index])) {
    lastScreen.size = size;
    const event = new Event("change");
    trust(event);
    dispatch(screen, event);
  }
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
  installFileSystem(false);
  return { storage: createStorageManager(store) };
}

function paintLevel(): number {
  const body = bodyOf(document);
  if (body?.firstChild == null) return 0;
  return (body.textContent ?? "").trim() !== "" ||
    body.querySelector("img, svg, canvas, video") != null
    ? 2
    : 1;
}

function define(name: string, value: unknown): void {
  markPlatform(name, value);
  Object.defineProperty(globalThis, name, {
    value,
    writable: true,
    configurable: true,
  });
}

const pendingFrames = new Set<number>();

function beginFrame(
  frame: (callback: FrameRequestCallback) => number,
  callback: FrameRequestCallback,
  registrar: object | null,
): number {
  const handle = frame(function begin(time) {
    if (frameHold.isHeld) {
      frameHold.moved.set(handle, frame(begin));
      return;
    }
    frameHold.moved.delete(handle);
    pendingFrames.delete(handle);
    const run = (): void => {
      callbackRealms.run(callback, registrar, () =>
        runScript("FrameRequestCallback", "user-callback", callback, [
          relativeTime(time),
        ]),
      );
    };
    if (didBeginFrame()) queueMicrotask(run);
    else run();
  });
  pendingFrames.add(handle);
  return handle;
}

function installFrameRequests(): void {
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
  if (framed.has(frame)) return;
  frameHold.request = frame;
  const cancel = cancelAnimationFrame;
  const waiting = new Map<number, () => void>();
  const started = new Map<number, number>();
  let next = 0x40_00_00_00;
  const startingFrame = (callback: FrameRequestCallback): number => {
    const registrar = callbackRealms.registering(callback);
    if (!isPrerendering()) return beginFrame(frame, callback, registrar);
    next += 1;
    const id = next;
    waiting.set(
      id,
      whenActivated(() => {
        waiting.delete(id);
        started.set(id, beginFrame(frame, callback, registrar));
      }),
    );
    return id;
  };
  framed.add(startingFrame);
  define("requestAnimationFrame", startingFrame);
  define("cancelAnimationFrame", (handle: number) => {
    waiting.get(handle)?.();
    waiting.delete(handle);
    const native = started.get(handle) ?? handle;
    started.delete(handle);
    pendingFrames.delete(native);
    cancel(frameHold.moved.get(native) ?? native);
    frameHold.moved.delete(native);
  });
}

function hardwareFields(host: ReturnType<typeof nativeHost>): object {
  const languages = Object.freeze(
    host?.languages != null && host.languages.length > 0
      ? [...host.languages]
      : ["en-US"],
  );
  const memory = deviceMemory(host?.physicalMemory);
  return {
    language: languages[0],
    languages,
    hardwareConcurrency: host?.hardwareConcurrency ?? 1,
    ...(memory != null && { deviceMemory: memory }),
  };
}

export function installWindow(): void {
  const host = nativeHost();
  installNavigation();
  installFrames();
  installStorageEvents();
  installNamedProperties();
  installSmil();
  if (Object.getPrototypeOf(globalThis) !== Window.prototype)
    Object.setPrototypeOf(globalThis, Window.prototype);
  Reflect.deleteProperty(globalThis, Symbol.toStringTag);
  exposeMemory(Reflect.get(globalThis, "console"));
  installCanvas();
  installMedia();
  defineFrom("mse", [
    "MediaCapabilities",
    "MediaSource",
    "MediaSourceHandle",
    "SourceBuffer",
    "SourceBufferList",
  ]);
  defineFrom("xpath", ["XPathEvaluator", "XPathExpression", "XPathResult"]);
  installReferrerPolicy();
  installPolicies();
  installScripts();
  installCrossOriginIsolated();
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
    origin: replaceable(globalThis, "origin", () => {
      try {
        return new URL(documentURL(document)).origin;
      } catch {
        return "null";
      }
    }),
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
  lastScreen.size = screenSize();
  getter("orientation", orientation);
  windowDocument.install(globalThis, () => document);
  windowLocation.install(globalThis, () => location);
  define("SharedWorker", SharedWorker);
  define("history", history);
  const cookies = installCookieStore(() => documentURL(document));
  Object.defineProperties(globalThis, {
    cookieStore: {
      get: cookies.cookieStore,
      enumerable: true,
      configurable: true,
    },
    navigation: {
      get: () => navigation,
      set: (value: unknown) => {
        Object.defineProperty(globalThis, "navigation", {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      },
      enumerable: true,
      configurable: true,
    },
  });
  const kind = profile();
  if (kind === "android") define("NavigatorUAData", NavigatorUAData);
  else {
    Reflect.deleteProperty(globalThis, "NavigatorUAData");
    Reflect.deleteProperty(globalThis, "OTPCredential");
  }
  const fields = Object.assign(navigatorFields(kind), {
    ...hardwareFields(host),
    onLine: !System.supported || System.isOnline(),
    cookieEnabled: true,
    maxTouchPoints: 5,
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
    ...navigatorMembers({
      fetch: Reflect.get(globalThis, "fetch"),
      baseURL: () => document.baseURI,
    }),
  });
  Object.defineProperties(fields, {
    ...Object.getOwnPropertyDescriptors(installDevice()),
    ...Object.getOwnPropertyDescriptors(
      linkedPart("geolocation")?.installGeolocation() ?? {},
    ),
    ...Object.getOwnPropertyDescriptors(
      linkedPart("contacts")?.installContacts() ?? {},
    ),
    ...Object.getOwnPropertyDescriptors(mediaDevicesMember()),
    ...Object.getOwnPropertyDescriptors(
      linkedPart("credentials")?.installCredentials() ?? {},
    ),
    ...Object.getOwnPropertyDescriptors(installServiceWorkers()),
    ...Object.getOwnPropertyDescriptors(installMediaSession()),
    ...Object.getOwnPropertyDescriptors(installAudioSession()),
    ...Object.getOwnPropertyDescriptors(navigatorGPU(host, kind)),
    ...Object.getOwnPropertyDescriptors({
      get mediaCapabilities() {
        return part("mse").mediaCapabilities();
      },
    }),
  });
  define("navigator", new Navigator(INTERNAL, fields));
  installWindowMembers({
    origin: () => location.origin,
    navigator: () => Reflect.get(globalThis, "navigator"),
  });
  Object.defineProperties(
    globalThis,
    Object.getOwnPropertyDescriptors(
      linkedPart("speech")?.installSpeech() ?? {},
    ),
  );
  installWebAssembly();
  installUpdates();
  define("screen", screen);
  readScale();
  Object.defineProperty(globalThis, "devicePixelRatio", {
    get: () => readScale() ?? 1,
    set: (value: unknown) => {
      define("devicePixelRatio", value);
    },
    configurable: true,
  });
  installFrameRequests();
  const request = requestAnimationFrame;
  installIdleCallbacks(define, {
    has: () => pendingFrames.size > 0,
    after: (run) => {
      request(() => {
        setTimeout(run, 0);
      });
    },
  });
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
  define("print", print);
  const windowDialogs = dialogs({
    isClosed: () => false,
    isSandboxed: () => false,
  });
  for (const [name, value] of Object.entries(windowDialogs))
    Object.defineProperty(globalThis, name, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  if (host != null) installDialogHost(host);
  navigationHooks.open = (href, target, source) => {
    openWindow(href, target, "noopener", ownerOf(source));
  };
  define("open", (url?: unknown, target?: unknown, features?: unknown) =>
    isPrerendering() ? null : openWindow(url, target, features),
  );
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
  const roots = new Set<object>([windowTarget, document, html]);
  setPassiveRoots((target) => roots.has(target) || target === bodyOf(document));
  const globals = {
    Window,
    BarProp,
    CrashReportContext,
    DOMStringList,
    External,
    MimeType,
    MimeTypeArray,
    Plugin,
    PluginArray,
    VirtualKeyboard,
    ...interfaceGlobals(),
    Event,
    CustomEvent,
    UIEvent,
    MouseEvent,
    WheelEvent,
    DragEvent,
    CompositionEvent,
    TextEvent,
    BeforeUnloadEvent,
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
    SecurityPolicyViolationEvent,
    ...reportingGlobals,
    ...navigationGlobals,
    ErrorEvent,
    EventTarget,
    MessageEvent,
    ToggleEvent,
    ContentVisibilityAutoStateChangeEvent,
    UserActivation,
    ...canvasWindowGlobals,
    ...mediaWindowGlobals,
    Clipboard: ClipboardInterface,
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
    ...linkedPart("geolocation")?.geolocationInterfaces(),
    ...linkedPart("contacts")?.contactsInterfaces(),
    ...linkedPart("credentials")?.credentialsInterfaces(),
    ...linkedPart("digitalgoods")?.installDigitalGoods(),
    ...installLaunch(),
    ...serviceWorkerInterfaces(),
    ...mediaSessionInterfaces,
    ...audioSessionInterfaces,
    ...linkedPart("speech")?.speechInterfaces(),
    ...cookies.globals,
    ...installGamepad(windowTarget, watchWindowListeners),
  };
  for (const [name, value] of Object.entries(globals)) define(name, value);
  exposeInterfaces();
  linkedPart("speech")?.speechAliases();
  installAliases();
  if (host == null) return;
  installPrerender(host, () => relativeTime(rawTime()), {
    visible: () => {
      setHidden(false);
    },
    changed: () => {
      const event = new Event("prerenderingchange");
      trust(event);
      dispatch(document, event);
    },
    focus: () => {
      fireOnWindow(new FocusEvent("focus"));
    },
  });
  gatePrerender(globalThis);
  if (isPrerendering()) {
    slots(document).visibilityState = "hidden";
    familiesVisibility(true);
  }
  host.back = (isAnimated = false) =>
    didRequestClose() || didNavigateBack(isAnimated);
  reportHistory(host);
  host.allowsLoad = canLoad;
  host.keyboard = keyboardChanged;
  host.environmentChanged = environmentChanged;
  setPermissionControls(host.permissions ?? null);
  if (!isPrerendering()) startVisible();
  host.visibility = (isHidden) => {
    if (isPrerendering()) return;
    try {
      setHidden(isHidden);
    } finally {
      fireOnWindow(
        new PageTransitionEvent(isHidden ? "pagehide" : "pageshow", {
          persisted: true,
        }),
      );
      if (isHidden) persistPageState();
    }
  };
}

function linkedPart<Name extends keyof Parts>(name: Name): Parts[Name] | null {
  return hasPart(name) ? part(name) : null;
}

function startVisible(): void {
  if (document.visibilityState === "visible") return;
  familiesVisibility(false);
  slots(document).visibilityState = "visible";
}

function familiesVisibility(isHidden: boolean): void {
  sensorsVisibility(isHidden);
  gamepadVisibility(isHidden);
  if (isPartLoaded("geolocation"))
    part("geolocation").geolocationVisibility(isHidden);
  if (isPartLoaded("speech")) part("speech").speechVisibility(isHidden);
}

function setHidden(isHidden: boolean): void {
  try {
    familiesVisibility(isHidden);
    if (isHidden) releaseWakeLocks();
    else permissionsChanged(null);
  } finally {
    slots(document).visibilityState = isHidden ? "hidden" : "visible";
    visibilityChanged(isHidden ? "hidden" : "visible");
    const event = new Event("visibilitychange", { bubbles: true });
    trust(event);
    dispatch(document, event);
  }
}

function print(): void {
  if (isPrerendering()) return;
  printDocument(document);
}

function reportHistory(host: Host): void {
  const { setHistory } = host;
  if (setHistory == null) return;
  let reported = "";
  beforeFlush(() => {
    if (hasLeftPage()) return;
    const step = historyStep();
    const action = canRequestClose() ? 1 : hasHistoryEntry(-1) ? 2 : 0;
    const key = `${step} ${action}`;
    if (key === reported) return;
    reported = key;
    setHistory(step, action);
  });
}
