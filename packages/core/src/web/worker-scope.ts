import { hasFamily } from "#native/linked";
import { permissionsChanged } from "#native/permissions";
import type { NetworkReading } from "./device.native.ts";
import type { Importer } from "./load.ts";
import type { ModuleRecord } from "./modules.ts";
import "./common.ts";
import type {
  RegistrationInfo,
  VersionInfo,
} from "./service-worker-objects.ts";
import type { ServiceScope } from "./service-worker-scope.ts";
import { runClassicScript, setParserURL } from "./classic-script.ts";
import { setCloneScope, transferList } from "./clone.ts";
import { policyState, SecurityPolicyViolationEvent } from "./csp.ts";
import { createStorageManager, StorageManager } from "./data-store.ts";
import { define, defineFrom } from "./define.ts";
import {
  CustomEvent,
  dispatch,
  DOMException,
  Event,
  EVENT_OWNER,
  EventTarget,
  exposeSecureMembers,
  handlerTarget,
  hasListeners,
  MessageEvent,
  PromiseRejectionEvent,
  trust,
  uncaughtEvent,
} from "./events.ts";
import { isTrustworthy, MAX_REDIRECTS } from "./fetch.ts";
import { FileReaderSync } from "./file-reader.ts";
import { installFileSystem } from "./file-system.ts";
import { FontFace, FontFaceSet, workerFonts } from "./font-faces.ts";
import { FileList } from "./form-data.ts";
import { exposeInterfaces, idl, illegal } from "./idl.ts";
import {
  installCrossOriginIsolated,
  setCrossOriginIsolated,
} from "./isolation.ts";
import { canLoadModule, canRedirectWorkerScript } from "./load.ts";
import { connectLocks, deliverLocks, lockManager } from "./locks.ts";
import {
  CONNECT,
  deliver,
  ERROR,
  FAILED,
  listen,
  LOCKS,
  logError,
  MESSAGE,
  NETWORK,
  open,
  post,
  SERVICE,
  setRuntimeURL,
  STORAGE,
  TRANSFORM,
} from "./messaging.ts";
import {
  evaluateModule,
  FetchFailure,
  fetchModule,
  inlineModule,
  linkModule,
  mainModules,
  UNKNOWN_IMPORTER,
} from "./modules.ts";
import {
  NetworkInformation,
  networkInformation,
  updateNetwork,
} from "./network-information.ts";
import {
  Notification,
  setNotificationBackend,
} from "./notification-objects.ts";
import { part } from "./parts.ts";
import {
  installPermissions,
  permissionReplied,
  relayPermissions,
} from "./permissions.ts";
import {
  PushManager,
  PushSubscription,
  PushSubscriptionOptions,
} from "./push-objects.ts";
import { rejectionTracker, trackRejections } from "./rejections.ts";
import { relayEvent } from "./relay.ts";
import { reportingGlobals } from "./reporting.ts";
import { localService } from "./service-worker-local.ts";
import { serviceObjects } from "./service-worker-objects.ts";
import {
  serviceEvents,
  serviceScope,
  serviceScopeInterfaces,
} from "./service-worker-scope.ts";
import { URL } from "./url/url.ts";
import {
  NavigatorUAData,
  navigatorUAData,
  setIdentitySource,
} from "./user-agent.ts";
import { installWebAssembly } from "./wasm-global.ts";
import {
  deliverResponse,
  installWorkerPolicies,
  native,
  settings,
  workerPolicies,
} from "./worker-host.ts";
import {
  shapeWorkerScope,
  workerLocation,
  WorkerLocation,
} from "./worker-members.ts";
import {
  receiveStorage,
  shutdownStorage,
  storageEstimate,
  storageGlobals,
} from "./worker-storage.ts";

type Handler = (...args: Array<unknown>) => unknown;

function canImport(target: string, requested = target): boolean {
  const policies = policyState.current();
  return canLoadModule(
    policies,
    "javascript",
    target,
    UNKNOWN_IMPORTER,
    requested,
  );
}

export function installWorkerScope(): void {
  class WorkerGlobalScope extends EventTarget {
    override [EVENT_OWNER](): object {
      return globalThis;
    }
  }
  class DedicatedWorkerGlobalScope extends WorkerGlobalScope {}
  class ServiceWorkerGlobalScope extends WorkerGlobalScope {}
  class SharedWorkerGlobalScope extends WorkerGlobalScope {}
  idl(WorkerGlobalScope, {}, "WorkerGlobalScope");
  idl(DedicatedWorkerGlobalScope, {}, "DedicatedWorkerGlobalScope");
  idl(ServiceWorkerGlobalScope, {}, "ServiceWorkerGlobalScope");
  idl(SharedWorkerGlobalScope, {}, "SharedWorkerGlobalScope");

  const { service } = settings;
  const isShared = settings.shared === true;
  const GlobalScope =
    service != null
      ? ServiceWorkerGlobalScope
      : isShared
        ? SharedWorkerGlobalScope
        : DedicatedWorkerGlobalScope;
  const scope = new GlobalScope();
  handlerTarget(globalThis, scope);
  const href = new URL(settings.url);
  const state = {
    isClosing: false,
    isReporting: false,
    isEvaluating: false,
    didFail: false,
  };

  function handler(name: string): Handler | null {
    const value: unknown = Reflect.get(globalThis, name);
    return typeof value === "function" ? (value as Handler) : null;
  }

  function reportError(error: unknown): void {
    if (state.isEvaluating) state.didFail = true;
    const event = uncaughtEvent(error, settings.url);
    const { message, filename, lineno, colno } = event;
    if (state.isReporting) {
      logError(message);
      return;
    }
    state.isReporting = true;
    try {
      dispatch(scope, event);
      if (
        service == null &&
        (!isShared || state.isEvaluating) &&
        !event.defaultPrevented
      )
        post(settings.port, ERROR, { message, filename, lineno, colno }, "");
    } finally {
      state.isReporting = false;
    }
  }

  const rootImporter: Importer =
    service == null
      ? { ...UNKNOWN_IMPORTER, creator: workerPolicies(settings.creator) }
      : UNKNOWN_IMPORTER;
  const held: { messages: Array<() => void> | null } = { messages: null };

  async function runModule(load: () => Promise<ModuleRecord>): Promise<void> {
    held.messages = [];
    try {
      const record = await load();
      await linkModule(record);
      try {
        await evaluateModule(record);
        evaluated(true);
      } catch (error) {
        reportError(error);
        evaluated(false);
      }
    } catch (error) {
      failed(!(error instanceof FetchFailure));
    } finally {
      const { messages } = held;
      held.messages = null;
      for (const message of messages) message();
    }
  }

  function isBundled(url: string): boolean {
    return new URL(url).pathname.includes("/__nativium/");
  }

  function didRunScript(url: string, context: string | null = null): boolean {
    const isModule = settings.type === "module";
    if (isModule && /^https?:/u.test(url) && !isBundled(url)) {
      void runModule(async () =>
        fetchModule(url, rootImporter, undefined, mainModules, {
          mode: "same-origin",
          isChecked: true,
        }),
      );
      return true;
    }
    const kind = context == null ? "main" : "import";
    let at = url;
    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
      const source =
        !isModule || at.startsWith("blob:") || at.startsWith("data:")
          ? native.read?.(at)
          : null;
      if (source != null) {
        if (isModule)
          void runModule(async () => inlineModule(source, url, rootImporter));
        else runClassicScript(source, at, context ?? "");
        return true;
      }
      const result = native.load?.(at);
      if (typeof result !== "string") return result === true;
      const target = URL.parse(result, at);
      if (
        target == null ||
        !canRedirectWorkerScript(
          service == null ? kind : "service",
          target,
          href,
        ) ||
        (kind === "import" && !canImport(target.href, url))
      )
        return false;
      at = target.href;
    }
    return false;
  }

  function importScripts(...urls: Array<unknown>): void {
    const prefix = "Failed to execute 'importScripts' on 'WorkerGlobalScope': ";
    if (settings.type === "module")
      throw new TypeError(
        `${prefix}Module scripts don't support importScripts().`,
      );
    const resolved = urls.map((url) => {
      try {
        return new URL(String(url), settings.url).href;
      } catch {
        throw new DOMException(
          `${prefix}The URL '${String(url)}' is invalid.`,
          "SyntaxError",
        );
      }
    });
    for (const url of resolved)
      if (!canImport(url) || !didRunScript(url, prefix))
        throw new DOMException(
          `${prefix}The script at '${url}' failed to load.`,
          "NetworkError",
        );
  }

  if (service != null) mainModules.redirect = "error";

  const local = service?.local == null ? null : localService(service.local);

  function sendService(
    value: unknown,
    prefix = "",
    transfer: Array<unknown> = [],
  ): void {
    if (local == null) post(settings.port, SERVICE, value, prefix, transfer);
    else local.send(value);
  }

  function evaluated(isOk: boolean, isFetched = true): void {
    if (service == null) return;
    const hasFetch =
      hasListeners(scope, "fetch") || typeof handler("onfetch") === "function";
    sendService(["evaluated", isOk, hasFetch, isFetched]);
  }

  function failed(isFetched = true): void {
    evaluated(false, isFetched);
    if (local != null) return;
    post(settings.port, FAILED, null, "");
    native.close?.();
  }

  const reachable = {
    languages: Object.freeze(
      settings.languages.length > 0 ? [...settings.languages] : ["en-US"],
    ),
    onLine: settings.onLine ?? true,
  };

  Object.setPrototypeOf(globalThis, GlobalScope.prototype);

  const services: { scope: ServiceScope | null } = { scope: null };
  const notifications = {
    permission: settings.notificationPermission ?? "default",
  };
  if (service == null) {
    setNotificationBackend({
      permission: () =>
        notifications.permission === "default"
          ? "denied"
          : notifications.permission,
      close: () => {},
    });
    const {
      BackgroundFetchManager,
      BackgroundFetchRecord,
      BackgroundFetchRegistration,
      NavigationPreloadManager,
      PeriodicSyncManager,
      ServiceWorkerRegistration,
      SyncManager,
    } = serviceObjects();
    Reflect.deleteProperty(
      Reflect.get(ServiceWorkerRegistration as object, "prototype") as object,
      "cookies",
    );
    const exposed = {
      BackgroundFetchManager,
      BackgroundFetchRecord,
      BackgroundFetchRegistration,
      Notification,
      PushManager,
      PushSubscription,
      PushSubscriptionOptions,
      NavigationPreloadManager,
      PeriodicSyncManager,
      ServiceWorkerRegistration,
      SyncManager,
    };
    for (const [name, value] of Object.entries(exposed)) define(name, value);
  }
  if (service != null) {
    const active = serviceScope({
      scope,
      info: service.client as RegistrationInfo,
      worker: service.worker as VersionInfo,
      permission: service.permission,
      send: sendService,
      reportError,
      events: serviceEvents(),
    });
    local?.attach(active.receive);
    services.scope = active;
    Object.assign(globalThis, {
      clients: active.clients,
      registration: active.registration,
      serviceWorker: active.serviceWorker,
      skipWaiting: active.skipWaiting,
      cookieStore: active.cookieStore,
      oncookiechange: null,
      oninstall: null,
      onactivate: null,
      onfetch: null,
      onnotificationclick: null,
      onnotificationclose: null,
      onpush: null,
      onpushsubscriptionchange: null,
      onsync: null,
      onperiodicsync: null,
    });
    const interfaces = { ...serviceObjects(), ...serviceScopeInterfaces };
    for (const [name, value] of Object.entries(interfaces)) define(name, value);
  }

  if (!isShared)
    Object.assign(globalThis, { onmessage: null, onmessageerror: null });
  Object.assign(globalThis, {
    self: globalThis,
    onerror: null,
    addEventListener: scope.addEventListener.bind(scope),
    removeEventListener: scope.removeEventListener.bind(scope),
    dispatchEvent: scope.dispatchEvent.bind(scope),
    importScripts,
    reportError,
  });
  if (isShared)
    Object.assign(globalThis, {
      name: settings.name,
      onconnect: null,
      close() {
        state.isClosing = true;
        shutdownStorage();
        post(settings.port, CONNECT, null, "");
        native.close?.();
      },
    });
  else if (service == null)
    Object.assign(globalThis, {
      name: settings.name,
      postMessage(message: unknown, options?: unknown) {
        const prefix =
          "Failed to execute 'postMessage' on 'DedicatedWorkerGlobalScope': ";
        post(
          settings.port,
          MESSAGE,
          message,
          prefix,
          transferList(options, prefix),
        );
      },
      close() {
        state.isClosing = true;
        shutdownStorage();
        native.close?.();
      },
    });
  for (const [name, value] of Object.entries(storageGlobals))
    define(name, value);
  installCrossOriginIsolated(WorkerGlobalScope.prototype);
  setCrossOriginIsolated(settings.crossOriginIsolated);
  installWorkerPolicies((event) => {
    dispatch(scope, event);
  });
  define("SecurityPolicyViolationEvent", SecurityPolicyViolationEvent);
  for (const [name, value] of Object.entries(reportingGlobals))
    define(name, value);
  define("FileReaderSync", FileReaderSync);
  define("FontFace", FontFace);
  define("FontFaceSet", FontFaceSet);
  const fonts = workerFonts();
  Object.defineProperty(WorkerGlobalScope.prototype, "fonts", {
    get: () => fonts,
    enumerable: true,
    configurable: true,
  });
  define("WorkerGlobalScope", WorkerGlobalScope);
  define(
    service != null
      ? "ServiceWorkerGlobalScope"
      : isShared
        ? "SharedWorkerGlobalScope"
        : "DedicatedWorkerGlobalScope",
    GlobalScope,
  );
  define("location", workerLocation(href));
  const { identity } = settings;
  const WORKER_NAVIGATOR = Symbol("WorkerNavigator");
  const navigators = new WeakSet<object>();

  class WorkerNavigator {
    constructor(token?: symbol) {
      if (token !== WORKER_NAVIGATOR)
        throw new TypeError("Illegal constructor");
      navigators.add(this);
    }
  }

  const workerNavigatorReaders: Record<string, () => unknown> = {
    userAgent: () => identity?.userAgent ?? "",
    appVersion: () => identity?.appVersion ?? "",
    appCodeName: () => "Mozilla",
    appName: () => "Netscape",
    product: () => "Gecko",
    platform: () => identity?.platform ?? "",
    language: () => reachable.languages[0],
    languages: () => reachable.languages,
    onLine: () => reachable.onLine,
    hardwareConcurrency: () =>
      settings.hardwareConcurrency ?? native.hardwareConcurrency ?? 1,
    locks: () => lockManager,
    mediaCapabilities: () => part("mse").mediaCapabilities(),
  };
  const { permissions } = installPermissions();
  relayPermissions((id, descriptor) => {
    post(settings.port, NETWORK, ["permission", id, descriptor], "");
  });
  workerNavigatorReaders.permissions = () => permissions;
  const storage = createStorageManager({ estimate: storageEstimate });
  workerNavigatorReaders.storage = () => storage;
  Reflect.deleteProperty(StorageManager.prototype, "persist");
  define("StorageManager", StorageManager);
  installFileSystem(!isShared && settings.service == null);
  if (settings.deviceMemory != null) {
    const memory = settings.deviceMemory;
    workerNavigatorReaders.deviceMemory = () => memory;
  }
  const connection =
    settings.network == null ? null : networkInformation(settings.network);
  if (connection != null) {
    workerNavigatorReaders.connection = () => connection;
    define("NetworkInformation", NetworkInformation);
  }
  if (identity?.hints != null) {
    const data = navigatorUAData(identity.hints);
    workerNavigatorReaders.userAgentData = () => data;
  }
  for (const [key, read] of Object.entries(workerNavigatorReaders)) {
    const get = function (this: object): unknown {
      if (!navigators.has(this)) throw illegal();
      return read();
    };
    Object.defineProperty(get, "name", { value: `get ${key}` });
    Object.defineProperty(WorkerNavigator.prototype, key, {
      get,
      enumerable: true,
      configurable: true,
    });
  }
  installWebAssembly();
  const loadGPU = native.webgpu;
  if (loadGPU != null && hasFamily("webgpu")) {
    const get = function (this: object): unknown {
      if (!navigators.has(this)) throw illegal();
      const webgpu = part("webgpu");
      const gpuHost = loadGPU();
      if (gpuHost != null) webgpu.setHost(gpuHost);
      return webgpu.gpu(
        settings.platform === "android" ? "rgba8unorm" : "bgra8unorm",
      );
    };
    Object.defineProperty(get, "name", { value: "get gpu" });
    Object.defineProperty(WorkerNavigator.prototype, "gpu", {
      get,
      enumerable: true,
      configurable: true,
    });
  }
  idl(WorkerNavigator);
  if (identity != null) setIdentitySource(() => identity);
  if (identity?.hints != null) define("NavigatorUAData", NavigatorUAData);
  define("WorkerNavigator", WorkerNavigator);
  defineFrom(
    "mse",
    isShared || service != null
      ? ["MediaCapabilities"]
      : [
          "MediaCapabilities",
          "MediaSource",
          "MediaSourceHandle",
          "SourceBuffer",
          "SourceBufferList",
        ],
  );
  define("navigator", new WorkerNavigator(WORKER_NAVIGATOR));
  const hasWebRTC =
    settings.webrtc === true &&
    native.webrtc != null &&
    !isShared &&
    service == null;
  if (hasWebRTC)
    defineFrom("webrtc", [
      "RTCDataChannel",
      "RTCEncodedAudioFrame",
      "RTCEncodedVideoFrame",
      "RTCRtpScriptTransformer",
      "RTCTransformEvent",
    ]);

  function changed(kind: unknown, value: unknown): void {
    if (kind === "network") {
      if (connection != null)
        updateNetwork(connection, value as NetworkReading);
      return;
    }
    if (kind === "permissions") {
      const [key, permission] = value as [
        string | null,
        NotificationPermission,
      ];
      notifications.permission = permission;
      permissionsChanged(key);
      return;
    }
    let type: string;
    if (kind === "languages" && Array.isArray(value) && value.length > 0) {
      reachable.languages = Object.freeze(value.map(String));
      type = "languagechange";
    } else if (kind === "online") {
      reachable.onLine = value === true;
      type = reachable.onLine ? "online" : "offline";
    } else return;
    const event = new Event(type);
    trust(event);
    dispatch(scope, event);
  }

  function network(event: Array<unknown>): void {
    const [op, id, ...rest] = event;
    const target = Number(id);
    switch (op) {
      case "system": {
        changed(rest[0], rest[1]);
        break;
      }
      case "permission": {
        permissionReplied(target, rest[0] === true, rest[1]);
        break;
      }
      case "spec": {
        const [name, member, detail] = rest;
        relayEvent(String(name), String(member), {
          ...(detail as object),
          id: target,
        });
        break;
      }
      default: {
        deliverResponse(op, target, rest);
      }
    }
  }

  setRuntimeURL(settings.runtime);
  if (URL.canParse("script-parser.js", settings.runtime))
    setParserURL(new URL("script-parser.js", settings.runtime).href);
  native.uncaught = reportError;
  connectLocks((message) => {
    post(settings.port, LOCKS, message, "");
  });
  listen(settings.port, (kind, data, ports) => {
    if (state.isClosing) return;
    if (kind === LOCKS) {
      const opened = open(data, ports);
      if (Array.isArray(opened?.data))
        deliverLocks(opened.data as Array<unknown>);
      return;
    }
    if (kind === NETWORK || kind === STORAGE) {
      const opened = open(data, ports);
      if (!Array.isArray(opened?.data)) return;
      if (kind === NETWORK) network(opened.data as Array<unknown>);
      else receiveStorage(opened.data as Array<unknown>);
      return;
    }
    switch (kind) {
      case CONNECT: {
        hold(() => connect(data, ports));
        break;
      }
      case SERVICE: {
        hold(() => receiveService(data, ports));
        break;
      }
      case TRANSFORM: {
        hold(() => {
          const opened = open(data, ports);
          if (opened != null)
            part("webrtc").startTransformer(opened.data, (event) => {
              trust(event);
              dispatch(scope, event);
            });
        });
        break;
      }
      case MESSAGE: {
        hold(() => receive(data, ports));
        break;
      }
      // No default
    }
  });

  function hold(run: () => void): void {
    if (held.messages == null) run();
    else held.messages.push(run);
  }

  function receiveService(
    data: ArrayBuffer | null,
    ports: Array<number>,
  ): void {
    const opened = open(data, ports);
    if (opened != null) services.scope?.receive(opened);
  }

  function isSecure(): boolean {
    const origin = URL.parse(href.origin);
    return origin == null || href.protocol === "file:" || isTrustworthy(origin);
  }

  function connect(data: ArrayBuffer | null, ports: Array<number>): void {
    const opened = open(data, ports);
    const [port] = opened?.ports ?? [];
    if (port == null) return;
    const event = new MessageEvent("connect", {
      data: null,
      ports: [port],
      source: port,
    });
    trust(event);
    dispatch(scope, event);
  }

  function receive(data: ArrayBuffer | null, ports: Array<number>): void {
    deliver(scope, data, ports);
  }

  setCloneScope("WorkerGlobalScope");
  define("WorkerLocation", WorkerLocation);
  define("CustomEvent", CustomEvent);
  define("PromiseRejectionEvent", PromiseRejectionEvent);
  define("MessageEvent", MessageEvent);
  define("FileList", FileList);
  exposeSecureMembers(isSecure());
  shapeWorkerScope(
    WorkerGlobalScope.prototype,
    { self: globalThis, origin: href.origin, isSecureContext: isSecure() },
    service == null
      ? {
          name: settings.name,
          handlers: isShared
            ? ["onconnect"]
            : [
                "onmessage",
                "onmessageerror",
                ...(hasWebRTC ? ["onrtctransform"] : []),
              ],
          report: isShared ? null : reportError,
        }
      : null,
  );
  trackRejections(
    rejectionTracker((event) => {
      trust(event);
      dispatch(scope, event);
    }),
  );
  exposeInterfaces();
  let isLoaded = true;
  state.isEvaluating = true;
  try {
    isLoaded = didRunScript(settings.url);
  } catch (error) {
    reportError(error);
  }
  state.isEvaluating = false;
  if (isLoaded && held.messages == null) evaluated(!state.didFail);
  if (isLoaded) {
    return;
  }

  failed();
}
