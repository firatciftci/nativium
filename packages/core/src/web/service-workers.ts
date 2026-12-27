import type {
  ReadableStream,
  ReadableStreamDefaultController,
} from "web-streams-polyfill";
import { nativeHost } from "#connection";
import type { RequestWire, UIOptions } from "./background-fetch-objects.ts";
import type { CookieSubscription } from "./cookie-subscriptions.ts";
import type { Request } from "./fetch.ts";
import type { MessagePort } from "./messaging.ts";
import type { NotificationToShow } from "./notification-objects.ts";
import type {
  RegistrationInfo,
  ServiceWorker,
  ServiceWorkerRegistration,
  VersionInfo,
  WorkerState,
} from "./service-worker-objects.ts";
import type { CallFailure, ClientInfo } from "./service-worker-scope.ts";
import {
  backgroundFetchIds,
  backgroundFetchOf,
  backgroundFetchResponse,
  forgetBackgroundFetch,
  isBackgroundFetchAborted,
  listenToBackgroundFetch,
  startBackgroundFetch,
  updateBackgroundFetchUI,
} from "./background-fetch.ts";
import { writeCookie } from "./cookie-store.ts";
import {
  cookieSubscriptions,
  forgetCookieSubscriptions,
  listenToCookies,
  subscribeCookies,
  unsubscribeCookies,
} from "./cookie-subscriptions.ts";
import { internalFetch, policyState } from "./csp.ts";
import { EngineRecords, pageRecords } from "./engine-records.ts";
import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  getHandler,
  MessageEvent,
  missingArguments,
  setHandler,
  trust,
  withEventHandlers,
} from "./events.ts";
import {
  dropAnswer,
  manualRedirect,
  Response,
  serviceFetch,
  setBodyOrigin,
  setReceivedHeaders,
  setResponse,
} from "./fetch.ts";
import { idl, slotted } from "./idl.ts";
import { canRunWorker, isSameOrigin } from "./load.ts";
import {
  postService,
  SERVICE_WORKER,
  serviceChannel,
  Worker,
} from "./messaging.ts";
import { Notification } from "./notification-objects.ts";
import {
  closeNotification,
  forgetNotifications,
  listenToNotifications,
  listNotifications,
  notificationPermission,
  requestNotificationPermission,
  showNotification,
  watchNotificationPermission,
} from "./notifications.ts";
import { part } from "./parts.ts";
import {
  forgetPush,
  isUnsubscribed,
  listenToPush,
  pushPermission,
  pushSubscription,
  subscribePush,
} from "./push.ts";
import { serviceObjects, ServiceRealm } from "./service-worker-objects.ts";
import {
  forgetSync,
  listenToSync,
  periodicSyncTags,
  registerPeriodicSync,
  registerSync,
  syncTags,
  unregisterPeriodicSync,
} from "./sync.ts";

type ScriptType = "classic" | "module";

type Version = {
  id: number;
  scriptURL: string;
  type: ScriptType;
  state: WorkerState;
  registration: Registration;
  source: string | null;
  worker: Worker | null;
  evaluated: Promise<boolean> | null;
  onEvaluated: ((isOk: boolean) => void) | null;
  events: Map<number, (isOk: boolean) => void>;
  fetches: Map<number, (answer: FetchAnswer) => void>;
  bodies: Map<
    number,
    {
      controller: ReadableStreamDefaultController<Uint8Array>;
      release: () => void;
    }
  >;
  hasFetch: boolean;
  isFetched: boolean;
  isSkipping: boolean;
  isOverdue: boolean;
  overdue: ReturnType<typeof setTimeout> | null;
};

const LAST_EVENTS = 300_000;

export type FetchAnswer =
  | { kind: "fallback" }
  | { kind: "error" }
  | {
      kind: "response";
      status: number;
      statusText: string;
      headers: Array<[string, string]>;
      received: Array<[string, string]> | null;
      body: ArrayBuffer | null;
      isStreamed: boolean;
      url: string;
      redirected: boolean;
      redirect: { status: number; location: string } | null;
    };

type Registration = {
  scope: string;
  updateViaCache: string;
  installing: Version | null;
  waiting: Version | null;
  active: Version | null;
  preload: { enabled: boolean; headerValue: string };
  isUnregistered: boolean;
};

type Stored = {
  scope: string;
  updateViaCache: string;
  scriptURL: string;
  type: ScriptType;
  preload: { enabled: boolean; headerValue: string };
};

const STORE_KEY = "nativium:service-workers";
const JS_TYPES = new Set([
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);
const INTERNAL = Symbol("service-worker-container");

const registry = new Map<string, Registration>();
const versions = new Map<number, Version>();
const clientState: {
  id: string;
  controller: Version | null;
  isStarted: boolean;
  isRestored: boolean;
  queue: Array<() => void>;
  ready: Promise<ServiceWorkerRegistration> | null;
  resolveReady: ((registration: ServiceWorkerRegistration) => void) | null;
  container: ServiceWorkerContainer | null;
  nextVersion: number;
  nextEvent: number;
} = {
  id: "",
  controller: null,
  isStarted: false,
  isRestored: false,
  queue: [],
  ready: null,
  resolveReady: null,
  container: null,
  nextVersion: 0,
  nextEvent: 0,
};

const records = new EngineRecords<Array<Stored>>(
  pageRecords(STORE_KEY),
  (text) => JSON.parse(text ?? "[]") as Array<Stored>,
  (list) => (list.length === 0 ? null : JSON.stringify(list)),
);

function persist({ scope }: Registration): void {
  void records.settle((list) => {
    const index = list.findIndex((item) => item.scope === scope);
    const registration = registry.get(scope);
    const version = registration?.active;
    if (registration == null || version == null) {
      if (index !== -1) list.splice(index, 1);
      return;
    }
    const stored: Stored = {
      scope,
      updateViaCache: registration.updateViaCache,
      scriptURL: version.scriptURL,
      type: version.type,
      preload: registration.preload,
    };
    if (index === -1) list.push(stored);
    else list[index] = stored;
  });
}

function isRestored(): boolean {
  if (clientState.isRestored) return true;
  const stored = records.current();
  if (stored == null) return false;
  clientState.isRestored = true;
  for (const item of stored) {
    const registration: Registration = {
      scope: item.scope,
      updateViaCache: item.updateViaCache,
      installing: null,
      waiting: null,
      active: null,
      preload: item.preload,
      isUnregistered: false,
    };
    registration.active = newVersion(
      registration,
      item.scriptURL,
      item.type,
      null,
    );
    registration.active.state = "activated";
    registry.set(item.scope, registration);
  }
  checkReady();
  return true;
}

function unreadable(prefix = ""): DOMException {
  return new DOMException(`${prefix}Storage data corrupted`, "UnknownError");
}

function activeVersion(scope: string): Version | null {
  container();
  isRestored();
  return registry.get(scope)?.active ?? null;
}

function newVersion(
  registration: Registration,
  scriptURL: string,
  type: ScriptType,
  source: string | null,
): Version {
  const version: Version = {
    id: ++clientState.nextVersion,
    scriptURL,
    type,
    state: "parsed",
    registration,
    source,
    worker: null,
    evaluated: null,
    onEvaluated: null,
    events: new Map(),
    fetches: new Map(),
    bodies: new Map(),
    hasFetch: false,
    isFetched: true,
    isSkipping: false,
    isOverdue: false,
    overdue: null,
  };
  versions.set(version.id, version);
  return version;
}

function versionInfo(version: Version | null): VersionInfo | null {
  return version == null
    ? null
    : { id: version.id, scriptURL: version.scriptURL, state: version.state };
}

function info(registration: Registration): RegistrationInfo {
  return {
    scope: registration.scope,
    updateViaCache: registration.updateViaCache,
    installing: versionInfo(registration.installing),
    waiting: versionInfo(registration.waiting),
    active: versionInfo(registration.active),
  };
}

function newest(registration: Registration): Version | null {
  return registration.installing ?? registration.waiting ?? registration.active;
}

function matching(url: string): Registration | null {
  isRestored();
  let best: Registration | null = null;
  for (const registration of registry.values())
    if (
      !registration.isUnregistered &&
      url.startsWith(registration.scope) &&
      (best == null || registration.scope.length > best.scope.length)
    )
      best = registration;
  return best;
}

function running(): Array<Version> {
  return [...versions.values()].filter((version) => version.worker != null);
}

function broadcast(message: Array<unknown>): void {
  for (const version of running()) postService(version.worker!, message);
}

function registrationChanged(registration: Registration): void {
  const snapshot = info(registration);
  realm().apply(snapshot);
  broadcast(["registration", snapshot]);
}

function setState(version: Version, state: WorkerState): void {
  version.state = state;
  registrationChanged(version.registration);
  realm().setState(version.id, state);
  broadcast(["state", version.id, state]);
  checkReady();
}

function updateFound(registration: Registration): void {
  realm().updateFound(registration.scope);
  broadcast(["updatefound", registration.scope]);
}

function clientInfo(): ClientInfo {
  return {
    id: clientState.id,
    url: location.href,
    type: "window",
    frameType: "top-level",
    visibilityState: document.visibilityState,
    focused: document.hasFocus(),
  };
}

async function isStarted(version: Version): Promise<boolean> {
  if (version.evaluated != null) return version.evaluated;
  version.evaluated = new Promise<boolean>((resolve) => {
    version.onEvaluated = resolve;
  });
  const worker = new Worker(version.scriptURL, {
    type: version.type,
    [SERVICE_WORKER]: {
      scope: version.registration.scope,
      id: version.id,
      client: info(version.registration),
      worker: versionInfo(version),
      permission: notificationPermission(),
    },
  });
  version.worker = worker;
  worker.addEventListener("error", () => {
    version.onEvaluated?.(false);
  });
  serviceChannel(worker, (opened) => {
    receive(version, opened);
  });
  return version.evaluated;
}

function stop(version: Version): void {
  clearTimeout(version.overdue ?? undefined);
  version.worker?.terminate();
  version.worker = null;
  version.evaluated = null;
  for (const done of version.events.values()) done(false);
  version.events.clear();
  for (const answer of version.fetches.values()) answer({ kind: "error" });
  version.fetches.clear();
  for (const id of version.bodies.keys())
    closeBody(version, id)?.error(new TypeError("network error"));
}

async function isFired(
  version: Version,
  type: string,
  init: Record<string, unknown>,
): Promise<boolean> {
  if (!(await isStarted(version)) || version.worker == null) return false;
  const id = ++clientState.nextEvent;
  return new Promise<boolean>((resolve) => {
    version.events.set(id, resolve);
    postService(version.worker!, ["event", id, type, init]);
  });
}

function makeRedundant(version: Version): void {
  const { registration } = version;
  if (registration.installing === version) registration.installing = null;
  if (registration.waiting === version) registration.waiting = null;
  if (registration.active === version) registration.active = null;
  setState(version, "redundant");
  stop(version);
  versions.delete(version.id);
}

function isBusy({ events, fetches, bodies }: Version): boolean {
  return events.size + fetches.size + bodies.size > 0;
}

function finishEvent(version: Version): void {
  const { registration } = version;
  if (registration.active === version && !isBusy(version))
    void tryActivate(registration);
}

function closeBody(
  version: Version,
  id: number,
): ReadableStreamDefaultController<Uint8Array> | null {
  const body = version.bodies.get(id);
  version.bodies.delete(id);
  body?.release();
  return body?.controller ?? null;
}

async function install(version: Version): Promise<void> {
  const { registration } = version;
  if (!(await isFired(version, "install", {}))) {
    makeRedundant(version);
    if (newest(registration) == null) forget(registration);
    return;
  }
  const previous = registration.waiting;
  if (previous != null) makeRedundant(previous);
  registration.installing = null;
  registration.waiting = version;
  setState(version, "installed");
  await tryActivate(registration);
}

async function tryActivate(registration: Registration): Promise<void> {
  const version = registration.waiting;
  if (version == null) return;
  const current = registration.active;
  if (current != null) {
    if (!version.isSkipping && isControlling(current)) return;
    if (isBusy(current) && !version.isOverdue) {
      version.overdue ??= setTimeout(() => {
        version.isOverdue = true;
        void tryActivate(registration);
      }, LAST_EVENTS);
      return;
    }
    makeRedundant(current);
  }
  registration.waiting = null;
  registration.active = version;
  if (current != null && clientState.controller === current) {
    clientState.controller = version;
    controllerChanged();
  }
  setState(version, "activating");
  persist(registration);
  await isFired(version, "activate", {});
  if (version.state === "activating") setState(version, "activated");
}

function isControlling(version: Version): boolean {
  return clientState.controller === version;
}

function forgetStored(registration: Registration): void {
  registry.delete(registration.scope);
  persist(registration);
  forgetNotifications(registration.scope);
  forgetPush(registration.scope);
  forgetSync(registration.scope);
  forgetCookieSubscriptions(registration.scope);
  forgetBackgroundFetch(registration.scope);
}

function forget(registration: Registration): void {
  forgetStored(registration);
  realm().forget(registration.scope);
}

async function subscribe(
  scope: string,
  options: Parameters<typeof subscribePush>[1],
  isWindow: boolean,
): ReturnType<typeof subscribePush> {
  const registration = registry.get(scope);
  return subscribePush(
    scope,
    options,
    isWindow,
    () =>
      registration != null &&
      registry.get(scope) === registration &&
      records.current()?.some((item) => item.scope === scope) === true,
  );
}

function controllerChanged(): void {
  const event = new Event("controllerchange");
  trust(event);
  const container = clientState.container;
  if (container != null) dispatch(container, event);
}

function checkReady(): void {
  const registration = matching(location.href);
  if (registration?.active == null || clientState.resolveReady == null) return;
  clientState.resolveReady(realm().registration(info(registration)));
  clientState.resolveReady = null;
}

function answer(version: Version, id: number, run: () => unknown): void {
  void (async () => {
    try {
      const value = await run();
      if (version.worker != null)
        postService(version.worker, ["result", id, true, value ?? null]);
    } catch (error) {
      const failure: CallFailure = {
        name: (error as Error).name,
        message: (error as Error).message,
      };
      if (version.worker != null)
        postService(version.worker, ["result", id, false, failure]);
    }
  })();
}

function isWithin(version: Version, url: string): boolean {
  return url.startsWith(version.registration.scope);
}

function clientsOf(
  version: Version,
  isUncontrolledIncluded: boolean,
  type: string,
): Array<ClientInfo> {
  if (type !== "window" && type !== "all") return [];
  if (isControlling(version)) return [clientInfo()];
  return isUncontrolledIncluded && location.origin === originOf(version)
    ? [clientInfo()]
    : [];
}

function originOf(version: Version): string {
  return new URL(version.scriptURL).origin;
}

function windowOpen(url: string): ClientInfo | null {
  const target = new URL(url, location.href);
  if (!isSameOrigin(target.origin, location.origin)) {
    nativeHost()?.openURL?.(target.href);
    return null;
  }
  location.assign(target.href);
  return { ...clientInfo(), url: target.href };
}

const CALLS: Record<
  string,
  (version: Version, ...args: Array<unknown>) => unknown
> = {
  get: (version, id) =>
    clientsOf(version, true, "all").find((client) => client.id === id) ?? null,
  matchAll: (version, isUncontrolledIncluded, type) =>
    clientsOf(version, isUncontrolledIncluded === true, String(type)),
  showNotification: async (_version, scope, record) =>
    showNotification(String(scope), record as NotificationToShow),
  getNotifications: async (_version, scope, tag, isTriggered) =>
    listNotifications(String(scope), String(tag), isTriggered === true),
  closeNotification: (_version, id) => {
    closeNotification(String(id));
  },
  pushSubscribe: async (_version, scope, options) =>
    subscribe(
      String(scope),
      options as Parameters<typeof subscribePush>[1],
      false,
    ),
  pushSubscription: async (_version, scope) => pushSubscription(String(scope)),
  pushUnsubscribe: async (_version, scope) => isUnsubscribed(String(scope)),
  pushPermission: async () => pushPermission(),
  syncRegister: async (_version, scope, tag) =>
    registerSync(String(scope), String(tag)),
  syncTags: async (_version, scope) => syncTags(String(scope)),
  cookieSubscribe: async (_version, scope, list) =>
    subscribeCookies(String(scope), list as Array<CookieSubscription>),
  cookieSubscriptions: async (_version, scope) =>
    cookieSubscriptions(String(scope)),
  cookieUnsubscribe: async (_version, scope, list) =>
    unsubscribeCookies(String(scope), list as Array<CookieSubscription>),
  cookieList: (_version, url) =>
    nativeHost()?.cookieList?.(String(url)) ?? "[]",
  cookieWrite: (_version, url, line) => {
    writeCookie(String(url), String(line));
  },
  periodicSyncRegister: async (_version, scope, tag, minInterval) =>
    registerPeriodicSync(String(scope), String(tag), Number(minInterval)),
  periodicSyncTags: async (_version, scope) => periodicSyncTags(String(scope)),
  periodicSyncUnregister: async (_version, scope, tag) =>
    unregisterPeriodicSync(String(scope), String(tag)),
  backgroundFetchGet: async (_version, scope, id) =>
    backgroundFetchOf(String(scope), String(id)),
  backgroundFetchIds: async (_version, scope) =>
    backgroundFetchIds(String(scope)),
  backgroundFetchAbort: async (_version, key) =>
    isBackgroundFetchAborted(String(key)),
  backgroundFetchResponse: async (_version, key, index) =>
    backgroundFetchResponse(String(key), Number(index)),
  backgroundFetchUpdateUI: async (_version, key, options) =>
    updateBackgroundFetchUI(String(key), options as UIOptions),
  claim: (version) => {
    if (version.registration.active !== version)
      throw new DOMException(
        "Only the active worker can claim clients.",
        "InvalidStateError",
      );
    if (
      isWithin(version, location.href) &&
      matching(location.href) === version.registration &&
      clientState.controller !== version
    ) {
      clientState.controller = version;
      controllerChanged();
    }
    return null;
  },
  skipWaiting: async (version) => {
    version.isSkipping = true;
    if (version.registration.waiting === version)
      await tryActivate(version.registration);
    return null;
  },
  openWindow: (version, url) => {
    const target = new URL(String(url), version.scriptURL);
    return windowOpen(target.href);
  },
  focus: (_version, id) => {
    if (id !== clientState.id) throw new TypeError("The client was not found.");
    return clientInfo();
  },
  navigate: (version, id, url) => {
    if (id !== clientState.id) throw new TypeError("The client was not found.");
    if (!isControlling(version))
      throw new TypeError(
        "This service worker is not the client's active service worker.",
      );
    return windowOpen(new URL(String(url), location.href).href);
  },
  update: async (version) => update(version.registration),
  unregister: async (version) => isUnregistered(version.registration),
  preload: async (version, change) =>
    preload(version.registration, change as Record<string, unknown>),
};

function receive(
  version: Version,
  { data, ports }: { data: unknown; ports: Array<MessagePort> },
): void {
  if (!Array.isArray(data)) return;
  const [op, ...rest] = data as Array<unknown>;
  switch (op) {
    case "evaluated": {
      version.hasFetch = rest[1] === true;
      version.isFetched = rest[2] !== false;
      version.onEvaluated?.(rest[0] === true);
      break;
    }
    case "fetched": {
      const [id, answer] = rest;
      const done = version.fetches.get(Number(id));
      version.fetches.delete(Number(id));
      done?.(answer as FetchAnswer);
      finishEvent(version);
      break;
    }
    case "piece": {
      const [id, piece] = rest;
      version.bodies
        .get(Number(id))
        ?.controller.enqueue(new Uint8Array(piece as ArrayBuffer));
      break;
    }
    case "ended":
    case "broken": {
      const body = closeBody(version, Number(rest[0]));
      if (op === "ended") body?.close();
      else body?.error(new TypeError("network error"));
      finishEvent(version);
      break;
    }
    case "done": {
      const [id, isOk] = rest;
      const done = version.events.get(Number(id));
      version.events.delete(Number(id));
      done?.(isOk === true);
      finishEvent(version);
      break;
    }
    case "call": {
      const [id, method, ...args] = rest;
      const run = CALLS[String(method)];
      answer(version, Number(id), () =>
        run == null ? null : run(version, ...args),
      );
      break;
    }
    case "post": {
      const [id, message] = rest;
      if (id !== clientState.id) return;
      const source = realm().worker(versionInfo(version));
      enqueue(() => {
        const event = new MessageEvent("message", {
          data: message,
          origin: location.origin,
          source,
          ports,
        });
        trust(event);
        const container = clientState.container;
        if (container != null) dispatch(container, event);
      });
      break;
    }
    default:
  }
}

function enqueue(task: () => void): void {
  if (clientState.isStarted) setTimeout(task, 0);
  else clientState.queue.push(task);
}

function startMessages(): void {
  if (clientState.isStarted) return;
  clientState.isStarted = true;
  const queued = clientState.queue.splice(0);
  for (const task of queued) setTimeout(task, 0);
}

async function preload(
  registration: Registration,
  change: Record<string, unknown>,
): Promise<{ enabled: boolean; headerValue: string }> {
  if (change.isEnabled != null || change.header != null) {
    if (registration.active == null)
      throw new DOMException(
        "The registration does not have an active worker.",
        "InvalidStateError",
      );
    if (typeof change.isEnabled === "boolean")
      registration.preload.enabled = change.isEnabled;
    if (typeof change.header === "string")
      registration.preload.headerValue = change.header;
    persist(registration);
  }
  return { ...registration.preload };
}

async function fetchScript(
  scriptURL: string,
  scope: string,
  updateViaCache: string,
  prefix: string,
  refusal: (message: string) => Error,
): Promise<{ source: string; maxScope: string }> {
  let response: globalThis.Response;
  try {
    const request = new globalThis.Request(scriptURL, {
      credentials: "same-origin",
      cache: updateViaCache === "all" ? "default" : "no-cache",
      headers: { "Service-Worker": "script" },
      redirect: "manual",
    });
    serviceFetch.bypassed.add(request);
    response = await internalFetch(request);
  } catch {
    throw new TypeError(
      `${prefix}An unknown error occurred when fetching the script.`,
    );
  }
  if (response.type === "opaqueredirect")
    throw refusal(
      `${prefix}The script resource is behind a redirect, which is disallowed.`,
    );
  if (!response.ok)
    throw new TypeError(
      `${prefix}A bad HTTP response code (${response.status}) was received when fetching the script.`,
    );
  const mime = (response.headers.get("content-type") ?? "")
    .split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  if (mime == null || mime === "")
    throw new DOMException(
      `${prefix}The script does not have a MIME type.`,
      "SecurityError",
    );
  if (!JS_TYPES.has(mime))
    throw new DOMException(
      `${prefix}The script has an unsupported MIME type ('${mime}').`,
      "SecurityError",
    );
  const allowed = response.headers.get("service-worker-allowed");
  const maxScope =
    allowed == null
      ? new URL("./", scriptURL).href
      : new URL(allowed, scriptURL).href;
  const maxPath = new URL(maxScope).pathname;
  const scopePath = new URL(scope).pathname;
  if (!scopePath.startsWith(maxPath))
    throw new DOMException(
      `${prefix}The path of the provided scope ('${scopePath}') is not under the max scope allowed ('${maxPath}'). Adjust the scope, move the Service Worker script, or use the Service-Worker-Allowed HTTP header to allow the scope.`,
      "SecurityError",
    );
  return { source: await response.text(), maxScope };
}

async function update(registration: Registration): Promise<void> {
  const current = newest(registration);
  if (current == null || registration.isUnregistered)
    throw new DOMException(
      "Failed to update a ServiceWorker: The registration has been unregistered.",
      "InvalidStateError",
    );
  const prefix = `Failed to update a ServiceWorker for scope ('${registration.scope}') with script ('${current.scriptURL}'): `;
  const { source } = await fetchScript(
    current.scriptURL,
    registration.scope,
    registration.updateViaCache,
    prefix,
    (message) => new TypeError(message),
  );
  if (current.source != null && current.source === source) return;
  if (current.source == null && registration.active === current) {
    current.source = source;
    return;
  }
  await installVersion(
    registration,
    current.scriptURL,
    current.type,
    source,
    prefix,
  );
}

async function installVersion(
  registration: Registration,
  scriptURL: string,
  type: ScriptType,
  source: string,
  prefix: string,
): Promise<void> {
  const version = newVersion(registration, scriptURL, type, source);
  if (!(await isStarted(version))) {
    stop(version);
    versions.delete(version.id);
    if (newest(registration) == null) forget(registration);
    throw new TypeError(
      `${prefix}${version.isFetched ? "ServiceWorker script evaluation failed" : "ServiceWorker cannot be started"}`,
    );
  }
  const previous = registration.installing;
  if (previous != null) makeRedundant(previous);
  registration.installing = version;
  setState(version, "installing");
  setTimeout(() => {
    updateFound(registration);
    void install(version);
  }, 0);
}

async function isUnregistered(registration: Registration): Promise<boolean> {
  if (
    registration.isUnregistered ||
    registry.get(registration.scope) !== registration
  )
    return false;
  registration.isUnregistered = true;
  forgetStored(registration);
  if (clientState.controller?.registration === registration) return true;
  for (const version of [
    registration.installing,
    registration.waiting,
    registration.active,
  ])
    if (version != null) makeRedundant(version);
  realm().forget(registration.scope);
  return true;
}

function resolveURL(value: unknown, prefix: string, what: string): URL {
  const text = String(value);
  try {
    return new URL(text, location.href);
  } catch {
    throw new TypeError(
      `${prefix}The ${what} provided ('${text}') cannot be parsed.`,
    );
  }
}

const realms: { current: ServiceRealm | null } = { current: null };

function realm(): ServiceRealm {
  realms.current ??= new ServiceRealm({
    postMessage: (id, message, transfer, prefix) => {
      const version = versions.get(id);
      if (version == null) return;
      void isStarted(version);
      if (version.worker == null) return;
      const eventId = ++clientState.nextEvent;
      postService(
        version.worker,
        ["message", clientInfo(), message, location.origin, eventId],
        prefix,
        transfer,
      );
      version.events.set(eventId, () => {});
    },
    update: async (scope) => {
      const registration = registry.get(scope);
      if (registration == null)
        throw new DOMException(
          "Failed to update a ServiceWorker: The registration has been unregistered.",
          "InvalidStateError",
        );
      await update(registration);
    },
    unregister: async (scope) => {
      const registration = registry.get(scope);
      return registration == null ? false : isUnregistered(registration);
    },
    preload: async (scope, change) => {
      const registration = registry.get(scope);
      if (registration == null)
        throw new DOMException(
          "The registration has been unregistered.",
          "InvalidStateError",
        );
      return preload(registration, change);
    },
    showNotification: async (scope, record) => showNotification(scope, record),
    getNotifications: async (scope, tag, isTriggered) =>
      listNotifications(scope, tag, isTriggered),
    push: {
      subscribe: async (scope, options) => subscribe(scope, options, true),
      getSubscription: pushSubscription,
      unsubscribe: isUnsubscribed,
      permissionState: async () => pushPermission(),
    },
    sync: {
      register: registerSync,
      tags: syncTags,
      registerPeriodic: registerPeriodicSync,
      periodicTags: periodicSyncTags,
      unregisterPeriodic: unregisterPeriodicSync,
    },
    cookies: {
      subscribe: subscribeCookies,
      subscriptions: cookieSubscriptions,
      unsubscribe: unsubscribeCookies,
    },
    backgroundFetch: {
      fetch: async (scope, id, requests: Array<RequestWire>, options) =>
        startBackgroundFetch(scope, id, requests, options),
      get: backgroundFetchOf,
      ids: backgroundFetchIds,
      abort: isBackgroundFetchAborted,
      response: backgroundFetchResponse,
      updateUI: updateBackgroundFetchUI,
    },
  });
  return realms.current;
}

const containers = slotted<{ token: symbol }>();

export class ServiceWorkerContainer extends EventTarget {
  declare oncontrollerchange: ((event: Event) => void) | null;
  declare onmessageerror: ((event: Event) => void) | null;

  constructor(token?: symbol) {
    super();
    if (token !== INTERNAL)
      throw new TypeError(
        "Failed to construct 'ServiceWorkerContainer': Illegal constructor",
      );
    containers.slots.set(this, { token });
  }

  get controller(): ServiceWorker | null {
    containers.slot(this);
    return realm().worker(versionInfo(clientState.controller));
  }

  get ready(): Promise<ServiceWorkerRegistration> {
    containers.slot(this);
    if (clientState.ready == null) {
      clientState.ready = new Promise((resolve) => {
        clientState.resolveReady = resolve;
      });
      checkReady();
    }
    return clientState.ready;
  }

  get onmessage(): unknown {
    return getHandler(this, "onmessage");
  }

  set onmessage(value: unknown) {
    setHandler(this, "onmessage", value);
    startMessages();
  }

  async register(
    scriptURL: unknown,
    options: unknown = {},
  ): Promise<ServiceWorkerRegistration> {
    containers.slot(this);
    if (arguments.length === 0)
      throw missingArguments("ServiceWorkerContainer", 1, 0);
    const raw = (options ?? {}) as Record<string, unknown>;
    const type = String(raw.type ?? "classic");
    const updateViaCache = String(raw.updateViaCache ?? "imports");
    const base = "Failed to register a ServiceWorker";
    const script = resolveURL(scriptURL, `${base}: `, "scriptURL");
    const scope =
      raw.scope == null
        ? new URL("./", script)
        : resolveURL(raw.scope, `${base}: `, "scope");
    scope.hash = "";
    const prefix = `${base} for scope ('${scope.href}') with script ('${script.href}'): `;
    if (!/^https?:$/u.test(script.protocol))
      throw new TypeError(
        `${prefix}The URL protocol of the script ('${script.href}') is not supported.`,
      );
    if (!isSameOrigin(script.origin, location.origin))
      throw new DOMException(
        `${prefix}The origin of the provided scriptURL ('${script.origin}') does not match the current origin ('${location.origin}').`,
        "SecurityError",
      );
    if (!isSameOrigin(scope.origin, location.origin))
      throw new DOMException(
        `${prefix}The origin of the provided scope ('${scope.origin}') does not match the current origin ('${location.origin}').`,
        "SecurityError",
      );
    if (!canRunWorker(policyState.current(), script.href))
      throw new DOMException(
        `${base}: The provided scriptURL ('${script.href}') violates the Content Security Policy.`,
        "SecurityError",
      );
    if (!isRestored()) throw unreadable(prefix);
    const existing = registry.get(scope.href);
    const current = existing == null ? null : newest(existing);
    if (
      existing != null &&
      current?.scriptURL === script.href &&
      current.type === type &&
      existing.updateViaCache === updateViaCache
    )
      return realm().registration(info(existing));
    const { source } = await fetchScript(
      script.href,
      scope.href,
      updateViaCache,
      prefix,
      (message) => new DOMException(message, "SecurityError"),
    );
    let registration = registry.get(scope.href);
    if (registration == null) {
      registration = {
        scope: scope.href,
        updateViaCache,
        installing: null,
        waiting: null,
        active: null,
        preload: { enabled: false, headerValue: "true" },
        isUnregistered: false,
      };
      registry.set(scope.href, registration);
    }
    registration.updateViaCache = updateViaCache;
    const latest = newest(registration);
    if (
      latest?.source === source &&
      latest.scriptURL === script.href &&
      latest.type === type
    )
      return realm().registration(info(registration));
    const object = realm().registration(info(registration));
    await installVersion(
      registration,
      script.href,
      type as ScriptType,
      source,
      prefix,
    );
    return object;
  }

  async getRegistration(
    clientURL: unknown = location.href,
  ): Promise<ServiceWorkerRegistration | undefined> {
    containers.slot(this);
    const url = resolveURL(
      clientURL,
      "Failed to execute 'getRegistration' on 'ServiceWorkerContainer': ",
      "documentURL",
    );
    if (url.origin !== location.origin)
      throw new DOMException(
        `Failed to execute 'getRegistration' on 'ServiceWorkerContainer': The origin of the provided documentURL ('${
          url.origin
        }') does not match the current origin ('${location.origin}').`,
        "SecurityError",
      );
    if (!isRestored())
      throw unreadable("Failed to get a ServiceWorkerRegistration: ");
    const registration = matching(url.href);
    return registration == null
      ? undefined
      : realm().registration(info(registration));
  }

  async getRegistrations(): Promise<Array<ServiceWorkerRegistration>> {
    containers.slot(this);
    if (!isRestored())
      throw unreadable("Failed to get ServiceWorkerRegistration objects: ");
    return [...registry.values()]
      .filter((registration) => !registration.isUnregistered)
      .map((registration) => realm().registration(info(registration)));
  }

  startMessages(): void {
    containers.slot(this);
    startMessages();
  }
}
withEventHandlers(ServiceWorkerContainer, ["controllerchange", "messageerror"]);
idl(ServiceWorkerContainer);

function container(): ServiceWorkerContainer {
  if (clientState.container != null) return clientState.container;
  clientState.id = crypto.randomUUID();
  const created = new ServiceWorkerContainer(INTERNAL);
  clientState.container = created;
  if (isRestored())
    clientState.controller = matching(location.href)?.active ?? null;
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", startMessages, {
      once: true,
    });
  else startMessages();
  return created;
}

function referrerOf(request: Request): string {
  if (request.referrer !== "about:client") return request.referrer;
  const policy = request.referrerPolicy;
  if (policy === "no-referrer") return "";
  return policy === "origin" || policy === "strict-origin"
    ? `${location.origin}/`
    : location.href.replace(/#.*$/u, "");
}

function receiveBody(
  version: Version,
  id: number,
  signal: Request["signal"],
): ReadableStream<Uint8Array> {
  const tell = (op: "pull" | "cancel"): void => {
    if (version.worker != null) postService(version.worker, [op, id]);
  };
  const drop = (): void => {
    if (closeBody(version, id) == null) return;
    tell("cancel");
    finishEvent(version);
  };
  return setBodyOrigin(
    new (part("streams").ReadableStream)<Uint8Array>({
      start(controller) {
        const abort = (): void => {
          drop();
          controller.error(signal?.reason);
        };
        version.bodies.set(id, {
          controller,
          release: () => signal?.removeEventListener("abort", abort),
        });
        if (signal?.aborted === true) abort();
        else signal?.addEventListener("abort", abort);
      },
      pull: () => {
        tell("pull");
      },
      cancel: drop,
    }),
    "worker",
  );
}

async function handleFetch(
  version: Version,
  request: Request,
): Promise<Response | null> {
  if (!(await isStarted(version)) || !version.hasFetch) return null;
  const worker = version.worker;
  if (worker == null) return null;
  const body =
    request.body == null ? null : await request.clone().arrayBuffer();
  const id = ++clientState.nextEvent;
  const streamed: { body: ReadableStream<Uint8Array> | null } = { body: null };
  const answer = await new Promise<FetchAnswer>((resolve) => {
    version.events.set(id, () => {});
    version.fetches.set(id, (given) => {
      if (given.kind === "response" && given.isStreamed)
        streamed.body = receiveBody(version, id, request.signal);
      resolve(given);
    });
    postService(
      worker,
      [
        "fetch",
        id,
        {
          url: request.url,
          method: request.method,
          headers: [...request.headers],
          body,
          mode: request.mode,
          credentials: request.credentials,
          cache: request.cache,
          redirect: request.redirect,
          referrer: referrerOf(request),
          referrerPolicy:
            request.referrerPolicy === ""
              ? "strict-origin-when-cross-origin"
              : request.referrerPolicy,
          clientId: clientState.id,
        },
      ],
      "",
      body == null ? [] : [body],
    );
  });
  if (answer.kind === "fallback") return null;
  const isRefused =
    answer.kind === "error" ||
    (answer.redirect == null
      ? answer.redirected && request.redirect !== "follow"
      : request.redirect !== "manual");
  if (isRefused) {
    dropAnswer(streamed);
    throw new TypeError("Failed to fetch");
  }
  const isValid = answer.status >= 200 && answer.status <= 599;
  const isNullBody = [101, 103, 204, 205, 304].includes(answer.status);
  if (isNullBody) dropAnswer(streamed);
  const response = new Response(
    isNullBody ? null : (streamed.body ?? answer.body),
    isValid
      ? {
          status: answer.status,
          statusText: answer.statusText,
          headers: answer.headers,
        }
      : { headers: answer.headers },
  );
  const { redirect } = answer;
  setResponse(response, {
    status: answer.status,
    url: answer.url === "" ? request.url : answer.url,
    redirected: answer.redirected,
    type: redirect == null ? "basic" : "opaqueredirect",
  });
  setReceivedHeaders(response, answer.received);
  return redirect == null
    ? response
    : manualRedirect(response, redirect.status, redirect.location);
}

async function fireEvent(
  scope: string,
  type: string,
  init: Record<string, unknown>,
): Promise<boolean | null> {
  const version = activeVersion(scope);
  if (version != null) return isFired(version, type, init);
  if (!clientState.isRestored) throw unreadable();
  return null;
}

function reset(): void {
  for (const version of versions.values()) stop(version);
  versions.clear();
  registry.clear();
  records.reset();
  realms.current = null;
  Object.assign(clientState, {
    controller: null,
    isStarted: false,
    isRestored: false,
    queue: [],
    ready: null,
    resolveReady: null,
    container: null,
  });
}

export function installServiceWorkers(): Record<string, unknown> {
  if (nativeHost()?.workerStart == null) return {};
  reset();
  serviceFetch.handle = (request): Promise<Response | null> | null => {
    container();
    const version = clientState.controller;
    return version == null ? null : handleFetch(version, request);
  };
  listenToNotifications((record, response) => {
    const version = activeVersion(record.scope);
    if (version == null) return;
    void isFired(
      version,
      response.isClosed ? "notificationclose" : "notificationclick",
      { record, action: response.action },
    );
  });
  listenToCookies(async (scope, change) => {
    const version = activeVersion(scope);
    return version == null
      ? null
      : isFired(version, "cookiechange", { ...change });
  });
  listenToSync(async (scope, type, init) => {
    const version = activeVersion(scope);
    if (version != null && !(await isStarted(version))) return "unstarted";
    return fireEvent(scope, type, init);
  });
  listenToBackgroundFetch(fireEvent, (info) => {
    broadcast(["backgroundFetch", info]);
  });
  listenToPush(async (scope, data) => {
    const version = activeVersion(scope);
    if (version != null) await isFired(version, "push", { data });
  });
  watchNotificationPermission((permission) => {
    for (const version of versions.values())
      if (version.worker != null)
        postService(version.worker, ["permission", permission]);
  });
  Object.defineProperty(Notification, "requestPermission", {
    value: requestNotificationPermission,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return {
    get serviceWorker() {
      return container();
    },
  };
}

export function serviceWorkerInterfaces(): Record<string, unknown> {
  if (nativeHost()?.workerStart == null) return {};
  return { ServiceWorkerContainer, ...serviceObjects() };
}
