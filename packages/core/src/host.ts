import type { PermissionControls } from "./native/permissions.ts";
import type { HeadlessNatives } from "./native/types.ts";
import type { Backend, FieldText } from "./renderer.ts";
import type { CallerTable, ScriptTools } from "./web/classic-script.ts";
import type { TrackHost } from "./web/mediastream.ts";
import type { RecorderHost } from "./web/parts/recorder.ts";
import type { WasmFactory } from "./web/parts/wasm/host.ts";
import type { AudioHost } from "./web/parts/webaudio/host.ts";
import type { GLHost } from "./web/parts/webgl/context.ts";
import type { WebGPUHost } from "./web/parts/webgpu/wire.ts";
import type { WebRTCHost } from "./web/parts/webrtc/wire.ts";

export type HostEnv = {
  dark?: boolean;
  fontScale?: number;
  width?: number;
  height?: number;
  reducedMotion?: boolean;
  scale?: number;
};

export type CoreStats = {
  restyled: number;
  built: number;
  laidOut: number;
  measured: number;
  reused: number;
  placed: number;
  full: number;
  accessible: number;
  sent: number;
};

export type HostStorage = {
  load: () => string;
  set: (key: string, value: string | null) => void;
  swap: (key: string, from: string | null, to: string | null) => boolean;
  clear: () => void;
  version?: () => number;
};

export type KeyHandle = { readonly __brand?: "KeyHandle" };

export type SubtleArgument = ArrayBuffer | string | number | KeyHandle;

export type SubtleBackend = (
  op: string,
  args: Array<SubtleArgument>,
  outputs?: Array<number>,
) => Array<ArrayBuffer | KeyHandle>;

export type Host = Backend & {
  platform?: string;
  profile?: "android" | "ios";
  name?: string;
  app?: string;
  reload?: (url?: string) => void;
  prerendering?: boolean;
  activate?: () => void;
  prerender?: (url: string) => void;
  cancelPrerender?: (url: string) => void;
  url?: string;
  languages?: Array<string>;
  dateFormats?: () => string;
  intlData?: (kind: string, locale: string, request: string) => string;
  intl?: boolean;
  cookie?: (url: string) => string;
  cookieList?: (url: string) => string;
  setCookie?: (url: string, cookie: string) => void;
  openURL?: (url: string) => void;
  dialog?: (
    kind: number,
    message: string,
    value: string,
    title: string,
  ) => string | null;
  dialogPause?: () => void;
  dialogResume?: () => boolean;
  finishWrites?: () => boolean;
  paused?: Host;
  isInPageCall?: () => boolean;
  wordBreaks?: (text: string) => Array<number>;
  back?: (isAnimated?: boolean) => boolean;
  setHistory?: (step: number, action: number) => void;
  commitAutofill?: () => void;
  allowsLoad?: (directive: string, url: string) => boolean;
  setLoadPolicy?: (policy: string) => void;
  visibility?: (isHidden: boolean) => void;
  keyboard?: (inset: number) => void;
  storage?: HostStorage;
  cache?: HostStorage;
  claim?: (name: string) => boolean;
  isClaimed?: (name: string) => boolean;
  release?: (name: string) => void;
  randomBytes?: (length: number) => ArrayBuffer;
  subtle?: SubtleBackend;
  codec?: (format: number, isDecoder: boolean) => object;
  codecPush?: (
    codec: object,
    bytes: Uint8Array,
    isFinal: boolean,
  ) => ArrayBuffer;
  gl?: () => GLHost | null;
  webgpu?: () => WebGPUHost | null;
  webrtc?: () => WebRTCHost | null;
  tracks?: TrackHost;
  wasm?: () => WasmFactory | null;
  audio?: () => AudioHost | null;
  recorder?: () => RecorderHost | null;
  canvas?: (
    commands: ArrayBuffer,
    count: number,
    strings: Array<string>,
    data: ArrayBuffer | null,
  ) => ArrayBuffer | null;
  focus?: (id: number) => [number, number, number] | null | undefined;
  blur?: (id: number) => void;
  scrollTo?: (id: number, x: number, y: number) => void;
  type?: (id: number, text: string, marked?: Array<string>) => void;
  scrollBy?: (id: number, dx: number, dy: number) => void;
  dispatch?: (id: number, type: string, x?: number, y?: number) => boolean;
  edit?: (
    id: number,
    base: FieldText,
    next: FieldText,
    isFocused: boolean,
  ) => void;
  history?: (
    id: number,
    kind: string,
    base: FieldText,
    next: FieldText,
  ) => void;
  selected?: (
    id: number,
    anchor: number,
    focus: number,
    length: number,
  ) => void;
  shownField?: (id: number) => [string, number, number] | null;
  key?: (id: number, key: string) => boolean;
  focused?: (id: number) => void;
  action?: (id: number, action: string, value?: string) => boolean;
  a11y?: () => ArrayBuffer;
  a11yRoles?: () => Array<string>;
  focusOrder?: () => Array<number>;
  hardwareKey?: (
    code: string,
    key: string,
    isDown: boolean,
    modifiers: number,
    isRepeat: boolean,
  ) => boolean;
  reader?: () => string;
  scrolled?: (id: number, x: number, y: number) => void;
  scrollEnded?: (id: number) => void;
  loaded?: (
    id: number,
    width: number,
    height: number,
    intrinsicWidth?: number,
    intrinsicHeight?: number,
    ratio?: number,
    orientation?: number,
  ) => void;
  failed?: (id: number) => void;
  baseURL?: string;
  viewport?: () => Array<number>;
  screen?: () => Array<number>;
  environmentChanged?: (isResized: boolean) => void;
  rect?: (id: number) => Array<number> | null;
  scrollSize?: (id: number) => Array<number> | null;
  svgQuery?: (
    id: number,
    op: number,
    text: string | null,
    args: Array<number>,
  ) => Array<number> | null;
  hitTest?: (x: number, y: number) => number | null;
  request?: (
    id: number,
    method: string,
    url: string,
    headers: Array<[string, string]>,
    body: ArrayBuffer | null,
    hasCredentials: boolean,
    keepalive: string | null,
  ) => void;
  cancelRequest?: (id: number) => void;
  requestSync?: (
    method: string,
    url: string,
    headers: Array<[string, string]>,
    body: ArrayBuffer | null,
    timeout: number,
    hasCredentials: boolean,
  ) => [string, ArrayBuffer];
  responded?: (
    id: number,
    status: number,
    statusText: string,
    url: string,
    headers: Array<[string, string]>,
  ) => void;
  received?: (id: number, chunk: ArrayBuffer) => void;
  completed?: (id: number, error: string | null) => void;
  layout?: () => Array<number>;
  stats?: () => CoreStats;
  computed?: (id: number, property: string) => string | null;
  query?: (scope: number, selector: string) => Array<number> | null;
  matches?: (id: number, selector: string, scope: number) => boolean | null;
  mediaMatches?: (query: string, scope: number) => boolean;
  beginPrint?: (scope: number, title: string) => void;
  endPrint?: () => void;
  loadLazyImages?: () => void;
  screenshot?: () => string | Promise<string>;
  sweep?: (
    target: number,
    dy: number,
    duration: number,
    done: (result: Record<string, number>) => void,
  ) => void;
  tap?: (x: number, y: number, surface?: number) => void;
  press?: (keys: string, isHeld: boolean) => void;
  drag?: (
    x: number,
    y: number,
    toX: number,
    toY: number,
    duration: number,
    surface?: number,
  ) => boolean | undefined;
  nativeCall?: (id: number, ...args: Array<unknown>) => unknown;
  nativeCallDirect?: (id: number, ...args: Array<unknown>) => unknown;
  nativeModule?: (name: string, hash: string) => number;
  nativeScratch?: (size: number) => ArrayBuffer;
  nativeObserve?: (id: number, isActive: boolean, object: number) => void;
  nativeObserveDirect?: (id: number, isActive: boolean, object: number) => void;
  nativeSettle?: (
    call: number,
    isOk: boolean,
    value: unknown,
    message?: string,
  ) => void;
  nativeEmit?: (
    id: number,
    data: ArrayBuffer | null,
    object?: number,
  ) => unknown;
  nativeAnswers?: (id: number) => boolean;
  nativeControl?: (id: number, op: number) => number | undefined;
  nativeMemory?: (object: object, bytes: number) => void;
  nativeStream?: (
    stream: number,
    state: number,
    value: unknown,
    message?: string,
  ) => void;
  nativeInvoke?: (callback: number, data: ArrayBuffer | null) => number;
  nativeRelease?: (callback: number) => void;
  nativeError?: (name: string, message: string) => Error;
  natives?: HeadlessNatives;
  permissions?: PermissionControls;
  setEnv?: (env: HostEnv) => void;
  animations?: (request: string) => string;
  snapshot?: (request: string) => void;
  text?: (request: string) => string;
  animationEvents?: () => void;
  frameEnd?: () => void;
  fonts?: () => string;
  loadFont?: (index: number) => void;
  fontsChanged?: () => void;
  send?: (text: string) => void;
  heldModules?: () => Array<string>;
  moduleCode?: (key: string) => string | null;
  keepModule?: (key: string, code: string) => void;
  receive?: (text: string) => void;
  portChannel?: () => Array<number>;
  portPost?: (
    port: number,
    json: string,
    data: ArrayBuffer | null,
    ports: Array<number>,
  ) => boolean;
  portStart?: (port: number) => void;
  portClose?: (port: number) => void;
  portJoin?: (name: string) => number;
  isDetachable?: (buffer: ArrayBuffer) => boolean;
  shareBuffer?: (buffer: object) => number;
  sharedBuffer?: (id: number) => object | null;
  portMessage?: (
    port: number,
    json: string,
    data: ArrayBuffer | null,
    ports: Array<number>,
  ) => void;
  blobRegister?: (url: string, type: string, data: ArrayBuffer) => boolean;
  blobRevoke?: (url: string) => void;
  blobRead?: (url: string) => [type: string, data: ArrayBuffer] | null;
  hardwareConcurrency?: number;
  physicalMemory?: number;
  workerStart?: (port: number, options: string) => number;
  workerTerminate?: (id: number) => void;
  worker?: string;
  load?: (url: string, global?: object) => boolean | string;
  scriptBase?: string;
  read?: (url: string) => string | null;
  evaluate?: (source: string, url: string, map?: string) => unknown;
  createRealm?: () => object | null;
  evaluateInRealm?: (
    global: object,
    source: string,
    url: string,
    map?: string,
  ) => unknown;
  setPromiseJobCallbacks?: (
    capture: () => unknown,
    before: (context: unknown, realm: object | null) => void,
    after: () => void,
  ) => boolean;
  setCodeGenerationCallback?: (
    callback:
      | ((
          global: object,
          source: string | undefined,
          original: unknown,
        ) => string | { error: string } | undefined)
      | undefined,
  ) => boolean;
  setIsHTMLDDA?: (object: object) => void;
  setOpaque?: (object: object) => void;
  setGlobalIndexHandler?: (
    global: object,
    canApply: (
      operation: "defineProperty" | "set" | "deleteProperty",
      index: number,
      shouldThrow: boolean,
    ) => boolean,
  ) => void;
  setGlobalIndex?: (global: object, index: number, value?: unknown) => void;
  createWindowProxy?: (global: object) => object;
  setDynamicImportCallback?: (
    callback:
      | ((
          specifier: string,
          attributes: Record<string, string>,
          referrer: string | undefined,
          global: object,
        ) => unknown)
      | undefined,
  ) => void;
  setSyntaxErrorCallback?: (
    callback:
      | ((
          kind: string,
          source: string,
          message: string,
          isStrict: boolean,
          parameters: string | undefined,
          body: string | undefined,
        ) => string | undefined)
      | undefined,
  ) => void;
  setWindowProxyTarget?: (proxy: object, global: object) => void;
  scriptTools?: ScriptTools;
  callers?: CallerTable;
  scriptSide?: (url: string) => "app" | "engine" | null;
  close?: () => void;
  uncaught?: (error: unknown) => void;
};

export function host(): Host {
  const found = (globalThis as typeof globalThis & { __nativium?: Host })
    .__nativium;
  if (found == null)
    throw new Error("no native host: globalThis.__nativium is missing");
  return found;
}
