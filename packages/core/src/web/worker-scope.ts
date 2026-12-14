import type { PolicyList } from "./csp.ts";
import type { ModuleRecord } from "./modules.ts";
import "./common.ts";
import type {
  RegistrationInfo,
  VersionInfo,
} from "./service-worker-objects.ts";
import type { ServiceScope } from "./service-worker-scope.ts";
import { runClassicScript, setParserURL } from "./classic-script.ts";
import { transferList } from "./clone.ts";
import {
  declaredPolicies,
  isAllowedURL,
  policyState,
  SecurityPolicyViolationEvent,
} from "./csp.ts";
import { define } from "./define.ts";
import {
  dispatch,
  DOMException,
  EVENT_OWNER,
  EventTarget,
  hasListeners,
  uncaughtEvent,
} from "./events.ts";
import { FileReaderSync } from "./file-reader.ts";
import { exposeInterfaces, idl, illegal } from "./idl.ts";
import {
  installCrossOriginIsolated,
  setCrossOriginIsolated,
} from "./isolation.ts";
import { connectLocks, deliverLocks, lockManager } from "./locks.ts";
import {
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
} from "./messaging.ts";
import {
  evaluateModule,
  fetchModule,
  inlineModule,
  linkModule,
} from "./modules.ts";
import { part } from "./parts.ts";
import { relayEvent } from "./relay.ts";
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
import { native, settings } from "./worker-host.ts";
import {
  receiveStorage,
  shutdownStorage,
  storageGlobals,
} from "./worker-storage.ts";

type Handler = (...args: Array<unknown>) => unknown;

class WorkerGlobalScope extends EventTarget {
  override [EVENT_OWNER](): object {
    return globalThis;
  }
}
class DedicatedWorkerGlobalScope extends WorkerGlobalScope {}
class ServiceWorkerGlobalScope extends WorkerGlobalScope {}
idl(WorkerGlobalScope, {}, "WorkerGlobalScope");
idl(DedicatedWorkerGlobalScope, {}, "DedicatedWorkerGlobalScope");
idl(ServiceWorkerGlobalScope, {}, "ServiceWorkerGlobalScope");

const { service } = settings;
const GlobalScope =
  service == null ? DedicatedWorkerGlobalScope : ServiceWorkerGlobalScope;
const scope = new GlobalScope();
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
    const onerror = handler("onerror");
    if (
      onerror?.call(globalThis, message, filename, lineno, colno, error) ===
      true
    )
      event.preventDefault();
    if (service == null && !event.defaultPrevented)
      post(settings.port, ERROR, { message, filename, lineno, colno }, "");
  } finally {
    state.isReporting = false;
  }
}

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
  } catch {
    evaluated(false);
    post(settings.port, FAILED, null, "");
    native.close?.();
  } finally {
    const { messages } = held;
    held.messages = null;
    for (const message of messages) message();
  }
}

function isBundled(url: string): boolean {
  return new URL(url).pathname.includes("/__nativium/");
}

function didRunScript(url: string, context = ""): boolean {
  const isModule = settings.type === "module";
  if (isModule && /^https?:/u.test(url) && !isBundled(url)) {
    void runModule(async () => fetchModule(url));
    return true;
  }
  const source =
    !isModule || url.startsWith("blob:") || url.startsWith("data:")
      ? native.read?.(url)
      : null;
  if (source == null) return native.load?.(url) === true;
  if (isModule) void runModule(async () => inlineModule(source, url));
  else runClassicScript(source, url, context);
  return true;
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
    if (
      !isAllowedURL(policyState.current(), "script-src-elem", url) ||
      !didRunScript(url, prefix)
    )
      throw new DOMException(
        `${prefix}The script at '${url}' failed to load.`,
        "NetworkError",
      );
}

const local = service?.local == null ? null : localService(service.local);

function sendService(
  value: unknown,
  prefix = "",
  transfer: Array<unknown> = [],
): void {
  if (local == null) post(settings.port, SERVICE, value, prefix, transfer);
  else local.send(value);
}

function evaluated(isOk: boolean): void {
  if (service == null) return;
  const hasFetch =
    hasListeners(scope, "fetch") || typeof handler("onfetch") === "function";
  sendService(["evaluated", isOk, hasFetch]);
}

const languages = Object.freeze(
  settings.languages.length > 0 ? [...settings.languages] : ["en-US"],
);

Object.setPrototypeOf(globalThis, GlobalScope.prototype);

const services: { scope: ServiceScope | null } = { scope: null };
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

Object.assign(globalThis, {
  self: globalThis,
  onmessage: null,
  onmessageerror: null,
  onerror: null,
  addEventListener: scope.addEventListener.bind(scope),
  removeEventListener: scope.removeEventListener.bind(scope),
  dispatchEvent: scope.dispatchEvent.bind(scope),
  importScripts,
  reportError,
});
if (service == null)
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
for (const [name, value] of Object.entries(storageGlobals)) define(name, value);
installCrossOriginIsolated(WorkerGlobalScope.prototype);
setCrossOriginIsolated(settings.crossOriginIsolated);
const workerPolicies: PolicyList = {
  policies: declaredPolicies(settings.policies ?? []),
  url: () =>
    /^https?:/u.test(settings.url) ? settings.url : href.protocol.slice(0, -1),
  self: () => (href.origin === "null" ? settings.url : href.origin),
  referrer: () => "",
  deliver: (event) => {
    dispatch(scope, event);
  },
};
policyState.current = () => workerPolicies;
policyState.response = settings.responsePolicies ?? [];
define("SecurityPolicyViolationEvent", SecurityPolicyViolationEvent);
define("FileReaderSync", FileReaderSync);
define("WorkerGlobalScope", WorkerGlobalScope);
define(
  service == null ? "DedicatedWorkerGlobalScope" : "ServiceWorkerGlobalScope",
  GlobalScope,
);
define(
  "location",
  Object.freeze({
    href: href.href,
    origin: href.origin,
    protocol: href.protocol,
    host: href.host,
    hostname: href.hostname,
    port: href.port,
    pathname: href.pathname,
    search: href.search,
    hash: href.hash,
    toString: () => href.href,
  }),
);
const { identity } = settings;
const WORKER_NAVIGATOR = Symbol("WorkerNavigator");
const navigators = new WeakSet<object>();

class WorkerNavigator {
  constructor(token?: symbol) {
    if (token !== WORKER_NAVIGATOR) throw new TypeError("Illegal constructor");
    navigators.add(this);
  }
}

const workerNavigatorFields = Object.entries({
  userAgent: identity?.userAgent ?? "",
  appVersion: identity?.appVersion ?? "",
  appCodeName: "Mozilla",
  appName: "Netscape",
  product: "Gecko",
  platform: identity?.platform ?? "",
  language: languages[0],
  languages,
  onLine: true,
  hardwareConcurrency: native.hardwareConcurrency ?? 1,
  locks: lockManager,
  ...(identity?.hints != null && {
    userAgentData: navigatorUAData(identity.hints),
  }),
});
for (const [key, value] of workerNavigatorFields) {
  const get = function (this: object): unknown {
    if (!navigators.has(this)) throw illegal();
    return value;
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
if (loadGPU != null) {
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
define("navigator", new WorkerNavigator(WORKER_NAVIGATOR));

function network(event: Array<unknown>): void {
  const [op, id, ...rest] = event;
  const target = Number(id);
  switch (op) {
    case "responded": {
      const [status, statusText, url, headers] = rest;
      native.responded?.(
        target,
        Number(status),
        String(statusText),
        String(url),
        headers as Array<[string, string]>,
      );
      break;
    }
    case "received": {
      native.received?.(target, rest[0] as ArrayBuffer);
      break;
    }
    case "completed": {
      native.completed?.(target, rest[0] == null ? null : String(rest[0]));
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
    default:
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
  if (kind === SERVICE) hold(() => receiveService(data, ports));
  else if (kind === MESSAGE) hold(() => receive(data, ports));
});

function hold(run: () => void): void {
  if (held.messages == null) run();
  else held.messages.push(run);
}

function receiveService(data: ArrayBuffer | null, ports: Array<number>): void {
  const opened = open(data, ports);
  if (opened != null) services.scope?.receive(opened);
}

function receive(data: ArrayBuffer | null, ports: Array<number>): void {
  const event = deliver(scope, data, ports);
  const onmessage = handler(`on${event.type}`);
  try {
    onmessage?.call(globalThis, event);
  } catch (error) {
    reportError(error);
  }
}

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
if (!isLoaded) {
  evaluated(false);
  post(settings.port, FAILED, null, "");
  native.close?.();
}
