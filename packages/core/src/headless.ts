import "./dom/html-element.ts";
import { Buffer } from "node:buffer";
import { types } from "node:util";
import { promiseHooks } from "node:v8";
import vm from "node:vm";
import type { AXAction, AXNode, Rect } from "./a11y.ts";
import type { HeadlessAppReview } from "./headless-app-review.ts";
import type { HeadlessAppleSignIn } from "./headless-apple-sign-in.ts";
import type { HeadlessAudioSession } from "./headless-audio-session.ts";
import type { HeadlessAuth } from "./headless-auth.ts";
import type { HeadlessBackgroundFetch } from "./headless-background-fetch.ts";
import type { HeadlessContacts } from "./headless-contacts.ts";
import type { HeadlessCrashReports } from "./headless-crash-reports.ts";
import type { HeadlessCredentials } from "./headless-credentials.ts";
import type { HeadlessDevice } from "./headless-device.ts";
import type { HeadlessDigitalGoods } from "./headless-digital-goods.ts";
import type { HeadlessExtensionStorage } from "./headless-extension-storage.ts";
import type { HeadlessGamepads } from "./headless-gamepad.ts";
import type { HeadlessGeolocation } from "./headless-geolocation.ts";
import type { HeadlessHaptics } from "./headless-haptics.ts";
import type { HeadlessIdentity } from "./headless-identity.ts";
import type { HeadlessInternals } from "./headless-internals.ts";
import type { HeadlessLaunch } from "./headless-launch.ts";
import type { HeadlessMediaSession } from "./headless-media-session.ts";
import type {
  HeadlessNativeTools,
  HeadlessStub,
  HeadlessSurface,
} from "./headless-natives.ts";
import type { HeadlessNotifications } from "./headless-notifications.ts";
import type { HeadlessPush } from "./headless-push.ts";
import type { HeadlessSecureStorage } from "./headless-secure-storage.ts";
import type { HeadlessSensors } from "./headless-sensors.ts";
import type { HeadlessSpeech } from "./headless-speech.ts";
import type { Host, HostStorage } from "./host.ts";
import type { Profile } from "./profile.ts";
import type { SNShadowRoot } from "./renderer.ts";
import type { Realms } from "./web/classic-script.ts";
import type { PromiseJobCallbacks } from "./web/job-context.ts";
import { decode, tree } from "./a11y.ts";
import { connection } from "./connection.ts";
import { installAnimations, pumpEvents } from "./dom/animation.ts";
import { setDeclaredPolicies } from "./dom/csp.ts";
import { installFonts } from "./dom/fonts.ts";
import { flushTextSelection, paintedParts } from "./dom/text-selection.ts";
import {
  environmentChanged,
  installWindow,
  keyboardChanged,
  resetKeyboard,
} from "./dom/window.ts";
import { headlessAudio } from "./headless-audio.ts";
import { canvasRun } from "./headless-canvas.ts";
import { HeadlessData } from "./headless-data.ts";
import {
  canHostLoad,
  loadFontFace,
  trackLoadPolicy,
} from "./headless-fonts.ts";
import { headlessGL, headlessWebGPU, headlessWebRTC } from "./headless-gl.ts";
import {
  dialogAnswers,
  dom,
  expose,
  isElement,
  native,
  own,
  printing,
  roles,
} from "./headless-internals.ts";
import { HeadlessNatives } from "./headless-natives.ts";
import { HeadlessPermissions } from "./headless-permissions.ts";
import { headlessRecorder } from "./headless-recorder.ts";
import { randomBuffer, subtle } from "./headless-subtle.ts";
import { fetchRelayed, spawnSync, syncCall } from "./headless-sync.ts";
import { headlessTracks } from "./headless-tracks.ts";
import { headlessWasm } from "./headless-wasm.ts";
import {
  cookieList,
  HeadlessWeb,
  nodeFetch,
  transfer,
} from "./headless-web.ts";
import { HeadlessWorkers, workerRuntime } from "./headless-workers.ts";
import { flushFrameworks } from "./hooks.ts";
import { imageSize } from "./image-size.ts";
import {
  activate,
  activeElement,
  beginFrame,
  body,
  bodyOrRoot,
  clear,
  codeOfKey,
  connect,
  didHostKey,
  didPerformAction,
  elementById,
  emulateComposition,
  emulateTyping,
  endFrame,
  flush,
  hostFailed,
  hostFocused,
  hostInput,
  hostLoaded,
  hostScrolled,
  hostScrollEnded,
  html,
  isBlockedImage,
  isTextControl,
  nativeHost,
  nodesOf,
  nodeTree,
  rejections,
  shouldInsertKey,
  slots,
  SNElement,
  textQuery,
} from "./renderer.ts";
import { installObjectURLs } from "./web/blob-url.ts";
import { createCacheStorage } from "./web/caches.ts";
import { connectCanvas } from "./web/canvas-commands.ts";
import { scriptHost } from "./web/classic-script.ts";
import { structuredClone } from "./web/clone.ts";
import {
  setDocumentPolicy,
  setReportingEndpoints,
} from "./web/crash-reporting.ts";
import { createCrypto, Crypto } from "./web/crypto.ts";
import {
  ConstructedDOMException,
  ProgressEvent,
  promiseHost,
  QuotaExceededError,
  report,
} from "./web/events.ts";
import { createFetch, Headers, Request, Response } from "./web/fetch.ts";
import { FileReader } from "./web/file-reader.ts";
import { Blob, File, FormData } from "./web/form-data.ts";
import { transformHandler } from "./web/handler-transform.ts";
import {
  IntersectionObserver,
  IntersectionObserverEntry,
} from "./web/intersection.ts";
import { setCrossOriginIsolated } from "./web/isolation.ts";
import { promiseJobHost } from "./web/job-context.ts";
import { connectMessaging, messagingGlobals } from "./web/messaging.ts";
import { transformModule } from "./web/module-transform.ts";
import { part } from "./web/parts.ts";
import { createIndexedDB } from "./web/parts/indexeddb/indexeddb.ts";
import { resetRenderTiming } from "./web/rendering.ts";
import { routeStringTimers } from "./web/scheduling.ts";
import { analyzeScript } from "./web/script-parser.ts";
import { serveEngine } from "./web/storage-server.ts";
import { createStorage, hostDataStore } from "./web/storage.ts";
import { functionFailure, syntaxFailure } from "./web/syntax-error.ts";
import { WebSocket } from "./web/websocket.ts";
import {
  XMLHttpRequest,
  XMLHttpRequestEventTarget,
  XMLHttpRequestUpload,
} from "./web/xhr.ts";

export type HeadlessAction = AXAction | "escape";

type TextSelectionState = {
  pieces: Array<{ x: number; y: number; width: number; height: number }>;
  handles: [[number, number, number], [number, number, number]] | null;
  menu: Array<string> | null;
  text: string;
  caret?: [number, number, number, number, string];
};

type HeadlessEditor = {
  text: string;
  start: number;
  end: number;
  composition: [number, number] | null;
  inputmode?: string | null;
  enterkeyhint?: string | null;
  autocapitalize?: string | null;
  autocorrect?: string | null;
  spellcheck?: string | null;
};

type SelectionPaint = {
  kind: "background" | "text";
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
};

export type HeadlessViewport = {
  width: number;
  height: number;
  fontScale?: number;
  dark?: boolean;
  safeArea?: [top: number, right: number, bottom: number, left: number];
  reducedMotion?: boolean;
  moreContrast?: boolean;
  reducedTransparency?: boolean;
  invertedColors?: boolean;
  highDynamicRange?: boolean;
  anyHover?: boolean;
  anyFinePointer?: boolean;
  scale?: number;
};
const PHONE: HeadlessViewport = { width: 390, height: 844 };
const FRAME = 1000 / 60;
const SETTLE_ROUNDS = 50;

const pageFetches = new WeakSet<object>();

function isOwnFetch(current: unknown): boolean {
  return (
    current === nodeFetch ||
    (typeof current === "function" && pageFetches.has(current))
  );
}

const promiseRealms = new WeakMap<object, object>([
  [Promise.prototype, globalThis],
]);

function realmOf(promise: Promise<unknown>): object | null {
  let prototype = Reflect.getPrototypeOf(promise);
  while (prototype != null) {
    const global = promiseRealms.get(prototype);
    if (global != null) return global;
    prototype = Reflect.getPrototypeOf(prototype);
  }
  return null;
}

const promiseJobs: { stop: (() => void) | null } = { stop: null };

const setPromiseJobCallbacks: PromiseJobCallbacks = (
  capture,
  before,
  after,
) => {
  promiseJobs.stop?.();
  const contexts = new WeakMap<Promise<unknown>, unknown>();
  const stop = promiseHooks.createHook({
    init: (promise) => {
      contexts.set(promise, capture());
    },
    before: (promise) => {
      before(contexts.get(promise), realmOf(promise));
    },
    after: () => {
      after();
    },
  });
  promiseJobs.stop = () => {
    Reflect.apply(stop, undefined, []);
  };
  return true;
};

type WindowProxyState = { global: object; proxy: object | null };

const proxyStates = new WeakMap<object, WindowProxyState>();
const RECEIVERS = new Map<string, number>([
  ["get", 1],
  ["set", 2],
]);

function nodeRealms(): Realms {
  const contexts = new WeakMap<object, vm.Context>();
  const sources = new WeakMap<object, Array<string>>();
  return {
    create: () => {
      const context = vm.createContext();
      const global = vm.runInContext("globalThis", context) as object;
      contexts.set(global, context);
      sources.set(global, []);
      promiseRealms.set(
        vm.runInContext("Promise.prototype", context) as object,
        global,
      );
      return global;
    },
    evaluate: (global, source, url) => {
      const context = contexts.get(global);
      if (context == null) throw new TypeError("not the global of a realm");
      sources.get(global)?.push(source);
      return vm.runInContext(source, context, { filename: url }) as unknown;
    },
    hasSource: (global, text) =>
      sources.get(global)?.some((source) => source.includes(text)) === true,
    createWindowProxy: (global) => {
      const state: WindowProxyState = { global, proxy: null };
      const handler: ProxyHandler<object> = {};
      for (const trap of Object.getOwnPropertyNames(Reflect) as Array<
        keyof typeof Reflect & keyof ProxyHandler<object>
      >)
        Object.defineProperty(handler, trap, {
          value: (_: object, ...rest: Array<unknown>): unknown =>
            Reflect.apply(Reflect[trap], Reflect, [
              state.global,
              ...rest.map((value, index) =>
                value === state.proxy && RECEIVERS.get(trap) === index
                  ? state.global
                  : value,
              ),
            ]),
        });
      const proxy = new Proxy(global, handler);
      state.proxy = proxy;
      proxyStates.set(proxy, state);
      return proxy;
    },
    setWindowProxyTarget: (proxy, global) => {
      const state = proxyStates.get(proxy);
      if (state != null) state.global = global;
    },
    standIn: (facade) => facade,
  };
}

function pageFetch(host: Parameters<typeof createFetch>[0]): unknown {
  const fetch = createFetch(host);
  pageFetches.add(fetch);
  return fetch;
}

type ImageSize = [width: number, height: number] | null;

type LoadedImage =
  | [
      width: number,
      height: number,
      intrinsicWidth?: number,
      intrinsicHeight?: number,
      ratio?: number,
      orientation?: number,
    ]
  | null;

export type HeadlessOptions = {
  url?: string;
  viewport?: HeadlessViewport;
  profile?: Profile;
  localStorage?: Map<string, string>;
  data?: HeadlessData;
  images?: (src: string) => ImageSize;
  cssImages?: (url: string) => Uint8Array | null | undefined;
  modules?: Record<string, HeadlessStub>;
  views?: Record<string, HeadlessStub>;
  crossOriginIsolated?: boolean;
  contentSecurityPolicy?: string;
  contentSecurityPolicyReportOnly?: string;
  reportingEndpoints?: string;
  documentPolicy?: string;
  prerendering?: boolean;
};

function forbidMainThreadWait(): void {
  Object.defineProperty(Atomics, "wait", {
    value: function wait(): never {
      throw new TypeError("Atomics.wait cannot be called in this context");
    },
    writable: true,
    configurable: true,
  });
  Object.defineProperty(Atomics.wait, "length", { value: 4 });
}

function* elements(root: SNElement | SNShadowRoot): Generator<SNElement> {
  for (const child of nodesOf(root)) {
    if (!(child instanceof SNElement)) continue;
    yield child;
    const { shadow } = slots(child);
    if (shadow != null) yield* elements(shadow);
    yield* elements(child);
  }
}

function imeEvent(
  op: string,
  detail: Record<string, unknown>,
): [string, unknown] {
  switch (op) {
    case "state": {
      return ["sync", undefined];
    }
    case "insert": {
      return [op, String(detail.text ?? "")];
    }
    case "paste": {
      return [op, String(detail.value ?? "")];
    }
    case "caret": {
      return [op, Number(detail.offset ?? 0)];
    }
    case "key": {
      return [op, { key: String(detail.key), shift: detail.shift === true }];
    }
    default: {
      return [op, detail];
    }
  }
}

function textOf(element: SNElement): string {
  let out = "";
  for (const child of nodesOf(element)) {
    if (child instanceof SNElement) out += textOf(child);
    else if (slots(child).kind === "text") out += child.data;
  }
  return out;
}

const shared = new native.Core();
connectCanvas(canvasRun);

function dataBytes(src: string): Uint8Array | null {
  const match = /^data:([^,]*),(.*)$/s.exec(src);
  if (match == null) return null;
  const [, meta = "", body = ""] = match;
  if (/;base64$/i.test(meta)) return Buffer.from(body, "base64");
  try {
    return Buffer.from(decodeURIComponent(body));
  } catch {
    return null;
  }
}

function dataImage(src: string): LoadedImage {
  const bytes = dataBytes(src);
  if (bytes == null) return null;
  const svg = native.svgSize(bytes);
  if (svg == null) {
    const size = imageSize(bytes);
    return size == null ? null : [size[0], size[1], -1, -1, -1, size[2]];
  }
  const [
    width = 0,
    height = 0,
    intrinsicWidth = -1,
    intrinsicHeight = -1,
    ratio = 0,
  ] = svg;
  return [width, height, intrinsicWidth, intrinsicHeight, ratio];
}

function memoryStorage(map: Map<string, string>): HostStorage {
  return {
    load: () => JSON.stringify(Object.fromEntries(map)),
    set: (key, value) => {
      if (value == null) map.delete(key);
      else map.set(key, value);
    },
    swap: (key, from, to) => {
      if ((map.get(key) ?? null) !== from) return false;
      if (to == null) map.delete(key);
      else map.set(key, to);
      return true;
    },
    clear: () => {
      map.clear();
    },
  };
}

class Headless {
  private readonly stop: unknown;
  private readonly images: (src: string) => LoadedImage;
  private readonly cssImages:
    | ((url: string) => Uint8Array | null | undefined)
    | undefined;
  private readonly pendingImages = new Set<string>();
  private readonly loaded = new WeakMap<SNElement, string>();
  private readonly replaced = new Map<number, string>();
  private readonly requests = new Map<number, AbortController>();
  private viewport: HeadlessViewport;
  private resizedByKeyboard = 0;
  private isResizing = false;
  private time: number;
  private readonly core = shared;
  private readonly internal: HeadlessInternals;
  private readonly host: Host;
  private backState = { step: 0, action: 0 };
  readonly permissions: HeadlessPermissions = new HeadlessPermissions();
  readonly device: HeadlessDevice;
  readonly sensors: HeadlessSensors;
  readonly geolocation: HeadlessGeolocation;
  readonly notifications: HeadlessNotifications;
  readonly backgroundFetch: HeadlessBackgroundFetch;
  readonly push: HeadlessPush;

  readonly mediaSession: HeadlessMediaSession;
  readonly audioSession: HeadlessAudioSession;
  readonly secureStorage: HeadlessSecureStorage;
  readonly haptics: HeadlessHaptics;
  readonly appleSignIn: HeadlessAppleSignIn;
  readonly appReview: HeadlessAppReview;
  readonly auth: HeadlessAuth;
  readonly digitalGoods: HeadlessDigitalGoods;
  readonly extensionStorage: HeadlessExtensionStorage;
  readonly crashReports: HeadlessCrashReports;
  readonly launches: HeadlessLaunch;
  readonly contacts: HeadlessContacts;
  readonly speech: HeadlessSpeech;
  readonly credentials: HeadlessCredentials;
  readonly identity: HeadlessIdentity;
  readonly gamepads: HeadlessGamepads;

  constructor(
    start: HeadlessStart,
    {
      url,
      viewport,
      profile = "android",
      localStorage,
      data,
      images,
      cssImages,
      modules,
      views,
      crossOriginIsolated,
      contentSecurityPolicy,
      contentSecurityPolicyReportOnly,
      reportingEndpoints = "",
      documentPolicy = "",
      prerendering,
    }: HeadlessOptions = {},
  ) {
    const web = new HeadlessWeb(undefined, data ?? new HeadlessData());
    this.viewport = viewport ?? PHONE;
    rejections.report = (message) => {
      throw new Error(message);
    };
    this.images = images ?? dataImage;
    this.cssImages = cssImages;
    this.core.setViewport({ ...this.viewport, profile });
    const natives = new HeadlessNatives(this.core, () => this.viewport, {
      modules: { ...web.stubs(), ...modules },
      views,
      elements: {
        byId: (node) => {
          const element = elementById(node);
          return element == null ? null : dom(element);
        },
        idOf: (element) => slots(own(element)).nodeId,
      },
    });
    Object.assign(globalThis, {
      IntersectionObserver,
      IntersectionObserverEntry,
    });
    for (const [name, backend] of [
      [
        "localStorage",
        memoryStorage(localStorage ?? new Map<string, string>()),
      ],
      ["sessionStorage", null],
    ] as const)
      Object.defineProperty(globalThis, name, {
        value: createStorage(backend),
        writable: true,
        configurable: true,
      });
    const host: Host = {
      ...(url != null && { url }),
      ...(prerendering === true && { prerendering }),
      profile,
      setHistory: (step, action) => {
        this.backState = { step, action };
      },
      apply: (words, strings) => this.core.apply(words, strings),
      rect: (id) => this.core.rect(id),
      scrollSize: (id) => this.core.scrollSize(id),
      svgQuery: (id, op, text, args) => this.core.svgQuery(id, op, text, args),
      hitTest: (x, y) => this.core.hitTest(x, y),
      computed: (id, property) => this.core.computed(id, property),
      query: (scope, selector) => this.core.query(scope, selector),
      matches: (id, selector, scope) => this.core.matches(id, selector, scope),
      mediaMatches: (query, scope) => this.core.mediaMatches(query, scope),
      dialog: (kind, message, value) =>
        dialogAnswers.answer?.(
          (["alert", "confirm", "prompt"] as const)[kind] ?? "alert",
          message,
          value,
        ) ?? null,
      beginPrint: (scope, title) => {
        const { width, height, margins } = printing.paper;
        printing.title = title;
        this.core.beginPrint(
          width,
          height,
          margins,
          scope === 0xff_ff_ff_ff ? null : scope,
        );
      },
      endPrint: () => {
        try {
          printing.inspect?.(
            this.core.pageGeometry(),
            this.core.pageRepeats(),
            this.core.printRoot(),
            this.core.pageMargins(),
          );
        } finally {
          this.core.endPrint();
        }
      },
      animations: (request) => this.core.animations(request),
      text: (request) => this.core.text(request),
      fonts: () => this.core.fonts(),
      loadFont: (index) => {
        void this.loadFont(index);
      },
      viewport: () => [
        this.viewport.width,
        this.viewport.height - this.resizedByKeyboard,
      ],
      screen: () => [this.viewport.width, this.viewport.height],
      focusOrder: () => this.core.a11yFocusOrder(),
      scrollTo: (id, x, y) => {
        this.scrollTo(id, x, y);
      },
      natives: natives.specs,
      permissions: this.permissions,
      request: (id, method, url, headers, body, hasCredentials) => {
        const controller = new AbortController();
        this.requests.set(id, controller);
        void transfer(
          host,
          id,
          url,
          { method, headers, body },
          controller.signal,
          hasCredentials ? web.cookies : null,
        ).finally(() => this.requests.delete(id));
      },
      cookie: (url) => web.cookies.getCookieStringSync(url, { http: false }),
      cookieList: (url) => cookieList(web.cookies, url),
      setCookie: (url, line) => {
        web.cookies.setCookieSync(line, url, {
          http: false,
          loose: true,
          ignoreError: true,
        });
      },
      cancelRequest: (id) => {
        this.requests.get(id)?.abort();
        web.cancel(id);
      },
      canvas: canvasRun,
      gl: headlessGL,
      webgpu: headlessWebGPU,
      webrtc: headlessWebRTC,
      tracks: headlessTracks,
      wasm: headlessWasm,
      audio: headlessAudio,
      recorder: headlessRecorder,
      requestSync: (method, url, headers, body, timeout, hasCredentials) => {
        const { json, data } = spawnSync(
          syncCall(method, url, headers, body, timeout, hasCredentials),
          hasCredentials ? web.cookies : null,
        );
        return [json, data];
      },
    };
    trackLoadPolicy(host);
    const workers = new HeadlessWorkers({
      target: () => host,
      report,
      source: workerRuntime,
      relay: async (call) =>
        fetchRelayed(call, call.hasCredentials ? web.cookies : null),
    });
    this.host = host;
    this.internal = { core: this.core, natives, web, workers };
    this.device = web.device;
    this.sensors = web.sensors;
    this.geolocation = web.geolocation;
    this.notifications = web.notifications;
    this.backgroundFetch = web.backgroundFetch;
    this.push = web.push;
    this.mediaSession = web.mediaSession;
    this.audioSession = web.audioSession;
    this.secureStorage = web.secureStorage;
    this.haptics = web.haptics;
    this.appleSignIn = web.appleSignIn;
    this.appReview = web.appReview;
    this.auth = web.auth;
    this.digitalGoods = web.digitalGoods;
    this.extensionStorage = web.extensionStorage;
    this.crashReports = web.crashReports;
    this.launches = web.launches;
    this.contacts = web.contacts;
    this.speech = web.speech;
    this.credentials = web.credentials;
    this.identity = web.identity;
    this.gamepads = web.gamepads;
    expose(this, this.internal);
    Object.assign(host, workers.host());
    scriptHost.evaluate = (source, url) =>
      vm.runInThisContext(source, { filename: url });
    scriptHost.realms = nodeRealms();
    promiseJobHost.set = setPromiseJobCallbacks;
    promiseHost.isPromise = types.isPromise;
    scriptHost.tools = {
      analyze: analyzeScript,
      transformModule,
      syntaxFailure,
      functionFailure,
      transformHandler,
    };
    connectMessaging(host);
    Object.assign(globalThis, messagingGlobals, { FileReader, ProgressEvent });
    installObjectURLs(URL);
    const webGlobals = {
      ...(isOwnFetch(fetch) && { fetch: pageFetch(host) }),
      Blob,
      File,
      FormData,
      Headers,
      Request,
      Response,
      XMLHttpRequestEventTarget,
      XMLHttpRequestUpload,
      XMLHttpRequest,
      WebSocket,
      structuredClone,
      DOMException: ConstructedDOMException,
      QuotaExceededError,
      crypto: createCrypto(randomBuffer, subtle),
      Crypto,
      SubtleCrypto: part("subtle").SubtleCrypto,
      CryptoKey: part("subtle").CryptoKey,
    };
    for (const [name, value] of Object.entries(webGlobals))
      Object.defineProperty(globalThis, name, {
        value,
        writable: true,
        configurable: true,
      });
    connect(host);
    connection.settle = () => {
      this.settle();
    };
    web.connect(host, (name, event, detail) =>
      natives.isBound(name) ? natives.emit(name, event, detail) : null,
    );
    const store = hostDataStore("http://localhost");
    if (store != null) {
      const indexedDB = createIndexedDB(store);
      const caches = createCacheStorage(store);
      serveEngine({ indexedDB: () => indexedDB, caches });
      const storage = Object.entries({ ...indexedDB, caches });
      for (const [name, value] of storage)
        Object.defineProperty(globalThis, name, {
          value,
          writable: true,
          configurable: true,
        });
    }
    web.setScale(this.viewport.scale ?? 3);
    installAnimations();
    installFonts();
    this.time = (
      JSON.parse(this.core.animations('{"op":"time"}')) as { now: number }
    ).now;
    this.core.animations(JSON.stringify({ op: "clock", time: this.time }));
    routeStringTimers();
    installWindow();
    setDeclaredPolicies([
      ...(contentSecurityPolicy == null
        ? []
        : [{ text: contentSecurityPolicy, disposition: "enforce" as const }]),
      ...(contentSecurityPolicyReportOnly == null
        ? []
        : [
            {
              text: contentSecurityPolicyReportOnly,
              disposition: "report" as const,
            },
          ]),
    ]);
    setReportingEndpoints(reportingEndpoints);
    setDocumentPolicy(documentPolicy);
    if (crossOriginIsolated != null)
      setCrossOriginIsolated(crossOriginIsolated);
    forbidMainThreadWait();
    clear();
    resetKeyboard();
    resetRenderTiming();
    this.core.requeuePendingImages();
    this.scrollTo(slots(html).nodeId, 0, 0);
    this.stop = start(dom(body));
    this.settle();
  }

  private applyViewport(): void {
    this.core.setViewport({
      ...this.viewport,
      height: this.viewport.height - this.resizedByKeyboard,
      profile: this.profile,
    });
  }

  private async loadFont(index: number): Promise<void> {
    await loadFontFace(
      this.core,
      index,
      nativeHost()?.url ?? "http://localhost/",
      nativeHost(),
    );
    nativeHost()?.fontsChanged?.();
  }

  private scrollTo(id: number, x: number, y: number): void {
    const [minX = 0, minY = 0, maxX = 0, maxY = 0] = (
      this.core.scroll(id) ?? []
    ).slice(5);
    const left = Math.max(minX, Math.min(x, maxX));
    const top = Math.max(minY, Math.min(y, maxY));
    this.core.setScroll(id, left, top);
    hostScrolled(id, left, top);
  }

  private allowsImage(url: string): boolean {
    const href = new URL(url, nativeHost()?.url ?? "http://localhost/").href;
    return canHostLoad(nativeHost(), "img-src", href);
  }

  private loadCssImages(): boolean {
    for (const index of this.core.wantedFonts()) void this.loadFont(index);
    let hasLoaded = false;
    for (const url of this.core.wantedImages()) this.pendingImages.add(url);
    for (const url of this.pendingImages) {
      if (!this.allowsImage(url)) {
        this.pendingImages.delete(url);
        this.core.setImageData(url, null);
        hasLoaded = true;
        continue;
      }
      const data = this.cssImages?.(url);
      if (data === undefined) continue;
      this.pendingImages.delete(url);
      this.core.setImageData(url, data);
      hasLoaded = true;
    }
    return hasLoaded;
  }

  private loadImages(): boolean {
    let hasLoaded = this.loadCssImages();
    for (const element of elements(bodyOrRoot())) {
      const isImage =
        slots(element).tag === "img" ||
        (slots(element).tag === "input" && element.type === "image");
      const src = isImage ? slots(element).attributes.get("src") : null;
      if (src == null || this.loaded.get(element) === src) continue;
      this.loaded.set(element, src);
      this.report(
        slots(element).nodeId,
        isBlockedImage(element) ? null : this.images(src),
      );
      hasLoaded = true;
    }
    for (const { node, url } of this.core.replacedImages()) {
      if (this.replaced.get(node) === url) continue;
      this.replaced.set(node, url);
      this.report(node, this.allowsImage(url) ? this.images(url) : null);
      hasLoaded = true;
    }
    return hasLoaded;
  }

  private report(id: number, size: LoadedImage): void {
    if (size == null) {
      hostFailed(id);
      return;
    }
    const [
      width,
      height,
      intrinsicWidth = -1,
      intrinsicHeight = -1,
      ratio = -1,
      orientation,
    ] = size;
    hostLoaded(
      id,
      width,
      height,
      ratio < 0 ? undefined : [intrinsicWidth, intrinsicHeight, ratio],
      orientation,
    );
  }

  private fragments(id: number): Array<Rect> {
    const values = this.core.fragments(id);
    const out: Array<Rect> = [];
    for (let index = 0; index + 3 < values.length; index += 4) {
      const [x = 0, y = 0, width = 0, height = 0] = values.slice(
        index,
        index + 4,
      );
      out.push({ x, y, width, height });
    }
    return out;
  }

  private tick(): boolean {
    const result = JSON.parse(
      this.core.animations(JSON.stringify({ op: "tick", time: this.time })),
    ) as { flags: number };
    if ((result.flags & 2) === 0) return false;
    pumpEvents();
    return true;
  }

  private contextMenuOf(element: SNElement): number | null {
    for (
      let current: SNElement | null = element;
      current != null;
      current = nodeTree.element(current)
    )
      for (const view of this.internal.natives.views.values())
        if (
          view.name === "menu" &&
          view.props.mode === "context" &&
          view.props.anchor === slots(current).nodeId
        )
          return view.handle;
    return null;
  }

  get profile(): Profile {
    return this.host.profile ?? "android";
  }

  set profile(value: Profile) {
    this.host.profile = value;
    this.core.setViewport({ ...this.viewport, profile: value });
  }

  get natives(): HeadlessNativeTools {
    return this.internal.natives;
  }

  settle(): void {
    if (this.isResizing) return;
    beginFrame();
    let rounds = 0;
    do {
      flushFrameworks();
      flush();
      rounds += 1;
    } while (
      (this.loadImages() || this.tick() || this.internal.natives.step()) &&
      rounds < SETTLE_ROUNDS
    );
    endFrame();
  }

  now(): number {
    return this.time;
  }

  advance(milliseconds: number): void {
    const end = this.time + milliseconds;
    do {
      this.time = Math.min(end, this.time + FRAME);
      this.settle();
    } while (this.time < end);
  }

  find<Match extends HTMLElement>(
    isMatch: (element: HTMLElement) => element is Match,
  ): Match;
  find(isMatch: (element: HTMLElement) => boolean): HTMLElement;
  find(isMatch: (element: HTMLElement) => boolean): HTMLElement {
    for (const element of elements(bodyOrRoot())) {
      if (isMatch(dom(element))) return dom(element);
    }
    throw new Error("no matching element");
  }

  *elements(): Generator<HTMLElement> {
    for (const element of elements(bodyOrRoot())) yield dom(element);
  }

  byTag<Tag extends keyof HTMLElementTagNameMap>(
    tag: Tag,
  ): HTMLElementTagNameMap[Tag];
  byTag<Tag extends keyof SVGElementTagNameMap>(
    tag: Tag,
  ): SVGElementTagNameMap[Tag];
  byTag(tag: string): Element {
    for (const element of elements(bodyOrRoot()))
      if (slots(element).tag === tag) return dom(element);
    throw new Error(`no <${tag}> element`);
  }

  byText(text: string): HTMLElement {
    return this.find((element) => textOf(own(element)).trim() === text);
  }

  text(element: Element = dom(bodyOrRoot())): string {
    return textOf(own(element));
  }

  rect(element: Element): Rect {
    this.settle();
    const [x = 0, y = 0, width = 0, height = 0] =
      this.core.rect(slots(own(element)).nodeId) ?? [];
    return { x, y, width, height };
  }

  rects(element: Element): Array<Rect> {
    this.settle();
    return this.fragments(slots(own(element)).nodeId);
  }

  textRects(element: Element): Array<Rect> {
    this.settle();
    const out: Array<Rect> = [];
    const children = nodesOf(own(element));
    for (const child of children) {
      if (child instanceof SNElement || slots(child).kind !== "text") continue;
      out.push(...this.fragments(slots(child).nodeId));
    }
    return out;
  }

  style(element: Element, property: string): string | null {
    this.settle();
    return this.core.computed(slots(own(element)).nodeId, property);
  }

  themeColor(): string | null {
    this.settle();
    return this.core.themeColor() ?? null;
  }

  tap(element: Element): void {
    const target = own(element);
    activate(target, "pointerdown");
    activate(target, "pointerup");
    activate(target, "click");
    this.settle();
  }

  drag(element: Element, path: Array<{ x: number; y: number }>): void {
    const target = own(element);
    const [first, ...rest] = path;
    activate(target, "pointerdown", first);
    for (const point of rest) activate(target, "pointermove", point);
    activate(target, "pointerup", rest.at(-1) ?? first);
    this.settle();
  }

  focused(): HTMLElement {
    return dom(activeElement());
  }

  type(element: Element, text: string): void {
    emulateTyping(own(element), text, () => {
      this.settle();
    });
  }

  compose(element: Element, text: string, marked: Array<string>): void {
    emulateComposition(own(element), text, marked, () => {
      this.settle();
    });
  }

  press(element: Element, key: string): boolean {
    const isDefault = shouldInsertKey(slots(own(element)).nodeId, key);
    this.settle();
    return isDefault;
  }

  keyboard(inset: number): void {
    const { keyboard } = JSON.parse(
      this.core.animations(JSON.stringify({ op: "viewport" })),
    ) as { keyboard: string };
    const resized = keyboard === "resizes-content" ? inset : 0;
    if (resized !== this.resizedByKeyboard) {
      this.resizedByKeyboard = resized;
      this.applyViewport();
      this.settle();
      environmentChanged(true);
    }
    keyboardChanged(inset);
    this.settle();
  }

  blur(): void {
    hostFocused(-1);
    this.settle();
  }

  scroll(element: Element, x: number, y: number): void {
    const target = own(element);
    this.settle();
    this.scrollTo(
      element === document.body ? slots(html).nodeId : slots(target).nodeId,
      x,
      y,
    );
    this.settle();
  }

  release(element: Element, x: number, y: number, dx = 0, dy = 0): void {
    const target = own(element);
    const id =
      element === document.body ? slots(html).nodeId : slots(target).nodeId;
    this.settle();
    this.scrollTo(id, x, y);
    this.settle();
    const [left = x + dx, top = y + dy] =
      this.core.snap(id, x, y, dx, dy) ?? [];
    this.scrollTo(id, left, top);
    this.settle();
    hostScrollEnded(id);
    this.settle();
  }

  surfaces(): Array<HeadlessSurface> {
    this.settle();
    return this.internal.natives.presented();
  }

  dismiss(reason: "outside" | "escape" = "outside"): boolean {
    if (this.internal.web.shares.length > 0) {
      this.internal.web.finishShare(false);
      this.settle();
      return true;
    }
    const top = this.internal.natives.top();
    if (top == null) throw new Error("nothing is presented");
    const isDismissed = this.internal.natives.dismiss(top.handle, reason);
    this.settle();
    return isDismissed;
  }

  select(title: string): void {
    const top = this.internal.natives.top();
    if (top?.name !== "menu") throw new Error("no menu is open");
    this.internal.natives.selectTitle(top.handle, title);
    this.settle();
  }

  longPress(element: Element): void {
    const { nodeId } = slots(own(element));
    for (const view of this.internal.natives.views.values()) {
      if (view.name !== "menu" || view.props.anchor !== nodeId) continue;
      this.internal.natives.open(view.handle);
      this.settle();
      return;
    }
    throw new Error("no context menu is attached");
  }

  tapHighlightAt(
    x: number,
    y: number,
  ): {
    color: [number, number, number, number];
    stroke: number;
    radii: Array<number>;
    rects: Array<{ x: number; y: number; width: number; height: number }>;
  } | null {
    this.settle();
    const id = this.core.hitTest(x, y);
    if (id == null) return null;
    const values = this.core.tapHighlight(id);
    if (values.length === 0) return null;
    const [r = 0, g = 0, b = 0, a = 0, stroke = 0] = values;
    const rects = [];
    for (let index = 13; index + 3 < values.length; index += 4) {
      const [x = 0, y = 0, width = 0, height = 0] = values.slice(
        index,
        index + 4,
      );
      rects.push({ x, y, width, height });
    }
    return { color: [r, g, b, a], stroke, radii: values.slice(5, 13), rects };
  }

  tapAt(x: number, y: number, surface?: Element): HTMLElement | null {
    this.settle();
    const id =
      surface == null
        ? this.core.hitTest(x, y)
        : this.core.hitTestSurface(slots(own(surface)).nodeId, x, y);
    const element = elementAt(id);
    if (element == null) return null;
    const point = { x, y };
    activate(element, "pointerdown", point);
    activate(element, "pointerup", point);
    activate(element, "click", point);
    this.settle();
    return dom(element);
  }

  dragAt(path: Array<{ x: number; y: number }>): void {
    this.settle();
    const [first, ...rest] = path;
    if (first == null) return;
    const resizing = this.core.resizeBegin(first.x, first.y);
    const hit = elementAt(this.core.hitTest(first.x, first.y));
    if (resizing == null) {
      if (hit == null) return;
      activate(hit, "pointerdown", first);
      for (const point of rest) activate(hit, "pointermove", point);
      activate(hit, "pointerup", rest.at(-1) ?? first);
    } else {
      for (const { x, y } of rest) {
        const size = this.core.resizeMove(x, y);
        if (size.every((side) => Number.isNaN(side))) continue;
        const value = size.map((side) => (Number.isNaN(side) ? "" : side));
        didPerformAction(resizing, "resize", value.join(" "));
        this.settle();
      }
      const isTap = rest.every(({ x, y }) => x === first.x && y === first.y);
      if (isTap && hit != null) activate(hit, "click", first);
    }
    this.settle();
  }

  longPressAt(x: number, y: number): boolean {
    this.settle();
    const element = elementAt(this.core.hitTest(x, y));
    if (element == null) return false;
    const point = { x, y };
    activate(element, "pointerdown", point);
    const menu = this.contextMenuOf(element);
    if (menu != null) this.internal.natives.open(menu);
    const result = this.internal.web.emit("sn.editor", "press", {
      x,
      y,
      claimed: menu != null,
    });
    if (menu == null) {
      activate(element, "pointerup", point);
      activate(element, "click", point);
    } else activate(element, "pointercancel", point);
    this.settle();
    return result === true;
  }

  dragHandle(
    handle: "start" | "end",
    path: Array<{ x: number; y: number }>,
  ): void {
    this.settle();
    for (const [index, { x, y }] of path.entries()) {
      const phase =
        index === 0 ? "begin" : index === path.length - 1 ? "end" : "move";
      this.internal.web.emit("sn.editor", "drag", { handle, x, y, phase });
      this.settle();
    }
  }

  activate(): void {
    this.host.activate?.();
    this.settle();
  }

  back({ animated = false }: { animated?: boolean } = {}): boolean {
    const isDone = this.host.back?.(animated) ?? false;
    this.settle();
    return isDone;
  }

  backAction(): { step: number; action: "none" | "close" | "history" } {
    this.settle();
    const { step, action } = this.backState;
    return {
      step,
      action: action === 1 ? "close" : action === 2 ? "history" : "none",
    };
  }

  setHidden(isHidden: boolean): void {
    this.host.visibility?.(isHidden);
    this.settle();
  }

  setOnline(isOnline: boolean): void {
    this.settle();
    this.internal.web.isOnline = isOnline;
    this.internal.web.emit("sn.system", "online", isOnline);
    this.settle();
  }

  setLanguages(languages: Array<string>): void {
    this.settle();
    this.internal.web.emit("sn.system", "languages", languages);
    this.settle();
  }

  editor(): HeadlessEditor | null {
    this.settle();
    flushTextSelection();
    return this.internal.web.editor as HeadlessEditor | null;
  }

  ime(op: string, detail: Record<string, unknown> = {}): unknown {
    this.settle();
    const result = this.internal.web.emit("sn.editor", ...imeEvent(op, detail));
    const { editor } = this.internal.web;
    if (editor != null && result != null && !Array.isArray(result))
      this.internal.web.editor = { ...editor, ...result };
    this.settle();
    return result;
  }

  textMenu(action: string): void {
    this.settle();
    this.internal.web.emit("sn.editor", "action", action);
    this.settle();
  }

  textSelection(): TextSelectionState | null {
    this.settle();
    flushTextSelection();
    return this.internal.web.textSelection as TextSelectionState | null;
  }

  selectionPaint(): Array<SelectionPaint> {
    this.textSelection();
    const drawn: Array<SelectionPaint> = [];
    for (const [node] of paintedParts()) {
      const spans =
        textQuery<Array<[number, number, number, number, number, string]>>({
          op: "highlightSpans",
          node,
        }) ?? [];
      for (const [kind, x, y, width, height, color] of spans)
        drawn.push({
          kind: kind === 1 ? "text" : "background",
          x,
          y,
          width,
          height,
          color,
        });
    }
    return drawn;
  }

  copied(): { text: string; html: string } | null {
    const entries = this.internal.web.clipboard;
    if (entries == null) return null;
    const read = (type: string): string => {
      const entry = entries.find((candidate) => candidate.type === type);
      return entry == null ? "" : new TextDecoder().decode(entry.data);
    };
    return { text: read("text/plain"), html: read("text/html") };
  }

  setClipboard(items: Record<string, string | Uint8Array>): void {
    this.internal.web.clipboard = Object.entries(items).map(
      ([type, value]) => ({
        type,
        data:
          typeof value === "string" ? new TextEncoder().encode(value) : value,
      }),
    );
  }

  denyPaste(isDenied: boolean): void {
    this.internal.web.isPasteDenied = isDenied;
  }

  paste(element: Element): boolean {
    const target = own(element);
    if (document.activeElement !== element) hostFocused(slots(target).nodeId);
    const entries = this.internal.web.clipboard ?? [];
    const items = entries.map(({ type, data }) =>
      type.startsWith("text/")
        ? { type, text: new TextDecoder().decode(data) }
        : { type, base64: Buffer.from(data).toString("base64") },
    );
    const isDefault = didPerformAction(
      slots(target).nodeId,
      "paste",
      JSON.stringify(items),
    );
    this.settle();
    const text = items.find((item) => item.type === "text/plain")?.text;
    if (isDefault && text != null && isTextControl(target)) {
      const { selectionStart, selectionEnd, value } =
        element as HTMLInputElement;
      const start = selectionStart ?? value.length;
      const end = selectionEnd ?? value.length;
      hostInput(
        slots(target).nodeId,
        value.slice(0, start) + text + value.slice(end),
      );
      this.settle();
    }
    return isDefault;
  }

  a11y(): AXNode {
    this.settle();
    const root = tree(decode(this.core.a11yTree(), roles));
    if (root == null) throw new Error("the accessibility tree has no root");
    return root;
  }

  focusOrder(): Array<HTMLElement> {
    this.settle();
    const out: Array<HTMLElement> = [];
    for (const id of this.core.a11yFocusOrder()) {
      const element = elementById(focusTarget(this.core, id));
      if (element != null) out.push(dom(element));
    }
    return out;
  }

  act(
    target: Element | AXNode,
    action: HeadlessAction,
    value?: string,
  ): boolean {
    this.settle();
    const isDone = didPerformAction(
      isElement(target) ? slots(own(target)).nodeId : target.id,
      action,
      value,
    );
    this.settle();
    return isDone;
  }

  tab(isBackward = false): boolean {
    return this.hardwareKey("Tab", { shiftKey: isBackward });
  }

  hardwareKey(key: string, { shiftKey = false } = {}): boolean {
    const code = codeOfKey(key);
    const modifiers = shiftKey ? 1 : 0;
    this.settle();
    const isDone = didHostKey(code, key, true, modifiers);
    this.settle();
    didHostKey(code, key, false, modifiers);
    this.settle();
    return isDone;
  }

  prefer(changes: Partial<HeadlessViewport>): void {
    const { width, height, scale } = this.viewport;
    this.viewport = { ...this.viewport, ...changes };
    this.isResizing = true;
    try {
      this.applyViewport();
      if (this.viewport.scale !== scale)
        this.internal.web.setScale(this.viewport.scale ?? 3);
      environmentChanged(
        this.viewport.width !== width || this.viewport.height !== height,
      );
    } finally {
      this.isResizing = false;
    }
    this.settle();
  }

  async destroy(): Promise<void> {
    this.internal.workers.close();
    if (typeof this.stop === "function") await (this.stop as () => unknown)();
    this.settle();
    this.internal.natives.closeAll();
    this.internal.web.close();
  }
}

export type HeadlessStart = (body: HTMLElement) => unknown;

function elementAt(id: number | null): SNElement | null {
  for (const element of elements(html))
    if (slots(element).nodeId === id) return element;
  return null;
}

export function launch(
  start: HeadlessStart,
  options?: HeadlessOptions,
): Headless {
  return new Headless(start, options);
}

export type { Headless };
export { walk } from "./a11y.ts";
export type { AXNode as HeadlessAXNode, Rect as HeadlessRect } from "./a11y.ts";
export { installWindow } from "./dom/window.ts";
export type { HeadlessAppReview } from "./headless-app-review.ts";
export type { HeadlessAppleSignIn } from "./headless-apple-sign-in.ts";
export type {
  HeadlessAudioSession,
  HeadlessAudioSessionState,
} from "./headless-audio-session.ts";
export type { HeadlessAuth, HeadlessAuthSession } from "./headless-auth.ts";
export type {
  HeadlessBackgroundFetch,
  HeadlessBackgroundFetchJob,
} from "./headless-background-fetch.ts";
export type { HeadlessContact, HeadlessContacts } from "./headless-contacts.ts";
export type {
  HeadlessCrash,
  HeadlessCrashReports,
} from "./headless-crash-reports.ts";
export type { HeadlessCredentials } from "./headless-credentials.ts";
export { HeadlessData } from "./headless-data.ts";
export type {
  HeadlessBattery,
  HeadlessDevice,
  HeadlessNetwork,
} from "./headless-device.ts";
export type {
  HeadlessDigitalGoods,
  HeadlessItem,
} from "./headless-digital-goods.ts";
export type { HeadlessExtensionStorage } from "./headless-extension-storage.ts";
export type { HeadlessFrame } from "./headless-frames.ts";
export type { HeadlessGamepad, HeadlessGamepads } from "./headless-gamepad.ts";
export type {
  HeadlessGeolocation,
  HeadlessPosition,
} from "./headless-geolocation.ts";
export type { HeadlessHaptics } from "./headless-haptics.ts";
export type {
  HeadlessIdentity,
  HeadlessIdentityAnswer,
  HeadlessIdentitySheet,
} from "./headless-identity.ts";
export type {
  HeadlessLaunch,
  HeadlessLaunchFile,
  HeadlessLaunchRecord,
} from "./headless-launch.ts";
export type {
  HeadlessMediaSession,
  HeadlessMediaSessionCommand,
  HeadlessMediaSessionState,
} from "./headless-media-session.ts";
export type {
  HeadlessCall,
  HeadlessNativeTools,
  HeadlessStub,
  HeadlessSurface,
  HeadlessView,
  HeadlessViewContext,
} from "./headless-natives.ts";
export type {
  HeadlessNotification,
  HeadlessNotifications,
} from "./headless-notifications.ts";
export type { HeadlessPermissions } from "./headless-permissions.ts";
export type { HeadlessPush } from "./headless-push.ts";
export type { HeadlessSecureStorage } from "./headless-secure-storage.ts";
export type {
  HeadlessSensorKind,
  HeadlessSensors,
} from "./headless-sensors.ts";
export type { HeadlessSpeech } from "./headless-speech.ts";
export type { MenuEntry as HeadlessMenuEntry } from "./native-types.ts";

function focusTarget(
  core: { animations: (request: string) => string },
  id: number,
): number {
  const found = JSON.parse(
    core.animations(JSON.stringify({ op: "scrollPseudo", node: id })),
  ) as { owner: number; scroller?: number } | null;
  return found == null ? id : (found.scroller ?? found.owner);
}
