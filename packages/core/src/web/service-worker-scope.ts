import type { ReadableStreamDefaultReader } from "web-streams-polyfill";
import type {
  BackgroundFetchBackend,
  BackgroundFetchInfo,
  ResponseWire,
} from "./background-fetch-objects.ts";
import type { CookieSubscription } from "./cookie-subscriptions.ts";
import type { EventTarget } from "./events.ts";
import type { MessagePort } from "./messaging.ts";
import type { NotificationRecord } from "./notification-objects.ts";
import type { PushSubscription, SubscriptionRecord } from "./push-objects.ts";
import type {
  RegistrationInfo,
  VersionInfo,
  WorkerState,
} from "./service-worker-objects.ts";
import {
  applyBackgroundFetch,
  BackgroundFetchRegistration,
  closeRecords,
  registrationOf,
  uiOptionsOf,
} from "./background-fetch-objects.ts";
import { transferList } from "./clone.ts";
import { cookieList, CookieStore, createCookieStore } from "./cookie-store.ts";
import {
  dispatch,
  DOMException,
  Event,
  family,
  listenerFailures,
  missingArguments,
  trust,
} from "./events.ts";
import {
  bodyOriginOf,
  receivedHeaders,
  redirectTargetOf,
  Request,
  Response,
} from "./fetch.ts";
import { idl, illegal, slotted } from "./idl.ts";
import {
  Notification,
  notificationOf,
  setNotificationBackend,
} from "./notification-objects.ts";
import { pushData, PushMessageData } from "./push-objects.ts";
import { ServiceRealm } from "./service-worker-objects.ts";

export type ClientInfo = {
  id: string;
  url: string;
  type: "window" | "worker" | "sharedworker";
  frameType: "top-level" | "nested" | "auxiliary" | "none";
  visibilityState: string;
  focused: boolean;
};

export type CallFailure = { name: string; message: string };

type Send = (
  value: unknown,
  prefix?: string,
  transfer?: Array<unknown>,
) => void;

const INTERNAL = Symbol("service-worker-scope");

function constructError(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

const pending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: unknown) => void }
>();
const channel: { send: Send | null; next: number } = { send: null, next: 0 };

export function failure({ name, message }: CallFailure): Error {
  return name === "TypeError"
    ? new TypeError(message)
    : new DOMException(message, name);
}

async function call(method: string, ...args: Array<unknown>): Promise<unknown> {
  const id = ++channel.next;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    channel.send?.(["call", id, method, ...args]);
  });
}

const extendable = family<{
  promises: Set<Promise<unknown>>;
  isActive: boolean;
}>("promises");

export class ExtendableEvent extends Event {
  constructor(type: string, init: EventInit = {}) {
    if (arguments.length === 0) throw missingArguments("ExtendableEvent", 1, 0);
    super(type, init);
    extendable.init(this, { promises: new Set(), isActive: false });
  }

  waitUntil(promise: unknown): void {
    if (arguments.length === 0)
      throw new TypeError(
        "Failed to execute 'waitUntil' on 'ExtendableEvent': 1 argument required, but only 0 present.",
      );
    const slot = extendable.of(this);
    if (!slot.isTrusted)
      throw new DOMException(
        "Failed to execute 'waitUntil' on 'ExtendableEvent': The event handler is already finished.",
        "InvalidStateError",
      );
    if (!slot.isActive && slot.promises.size === 0)
      throw new DOMException(
        "Failed to execute 'waitUntil' on 'ExtendableEvent': The event handler is already finished and no extend lifetime promises are outstanding.",
        "InvalidStateError",
      );
    const settled = Promise.resolve(promise);
    slot.promises.add(settled);
    void (async () => {
      await Promise.allSettled([settled]);
      queueMicrotask(() => {
        slot.promises.delete(settled);
      });
    })();
  }
}
idl(ExtendableEvent);

export class InstallEvent extends ExtendableEvent {}
idl(InstallEvent);

type MessageInit = EventInit & {
  data?: unknown;
  origin?: string;
  lastEventId?: string;
  source?: object | null;
  ports?: Iterable<unknown>;
};

const extendableMessage = family<{
  data: unknown;
  origin: string;
  lastEventId: string;
  source: object | null;
  ports: ReadonlyArray<unknown>;
}>("lastEventId");

export class ExtendableMessageEvent extends ExtendableEvent {
  constructor(type: string, init: MessageInit = {}) {
    if (arguments.length === 0)
      throw missingArguments("ExtendableMessageEvent", 1, 0);
    super(type, init);
    extendableMessage.init(this, {
      data: init.data ?? null,
      origin: init.origin ?? "",
      lastEventId: init.lastEventId ?? "",
      source: init.source ?? null,
      ports: Object.freeze([...(init.ports ?? [])]),
    });
  }

  get data(): unknown {
    return extendableMessage.of(this).data;
  }

  get origin(): string {
    return extendableMessage.of(this).origin;
  }

  get lastEventId(): string {
    return extendableMessage.of(this).lastEventId;
  }

  get source(): object | null {
    return extendableMessage.of(this).source;
  }

  get ports(): ReadonlyArray<unknown> {
    return extendableMessage.of(this).ports;
  }
}
idl(ExtendableMessageEvent);

type FetchInit = EventInit & {
  request?: unknown;
  clientId?: string;
  resultingClientId?: string;
  handled?: Promise<undefined>;
  preloadResponse?: Promise<unknown>;
};

const fetchSlots = family<{
  request: Request;
  clientId: string;
  resultingClientId: string;
  handled: Promise<undefined>;
  preloadResponse: Promise<unknown>;
  response: Promise<unknown> | null;
}>("request");

export class FetchEvent extends ExtendableEvent {
  constructor(type: string, init?: FetchInit) {
    if (arguments.length < 2)
      throw missingArguments("FetchEvent", 2, arguments.length);
    if (init?.request == null)
      throw new TypeError(
        "Failed to construct 'FetchEvent': Failed to read the 'request' property from 'FetchEventInit': Required member is undefined.",
      );
    if (!(init.request instanceof Request))
      throw new TypeError(
        "Failed to construct 'FetchEvent': Failed to read the 'request' property from 'FetchEventInit': Failed to convert value to 'Request'.",
      );
    super(type, init);
    fetchSlots.init(this, {
      request: init.request,
      clientId: init.clientId ?? "",
      resultingClientId: init.resultingClientId ?? "",
      handled: init.handled ?? new Promise<undefined>(() => {}),
      preloadResponse: init.preloadResponse ?? Promise.resolve(undefined),
      response: null,
    });
  }

  get request(): Request {
    return fetchSlots.of(this).request;
  }

  get clientId(): string {
    return fetchSlots.of(this).clientId;
  }

  get resultingClientId(): string {
    return fetchSlots.of(this).resultingClientId;
  }

  get handled(): Promise<undefined> {
    return fetchSlots.of(this).handled;
  }

  get preloadResponse(): Promise<unknown> {
    return fetchSlots.of(this).preloadResponse;
  }

  respondWith(response: unknown): void {
    const slot = fetchSlots.of(this);
    const prefix = "Failed to execute 'respondWith' on 'FetchEvent': ";
    if (arguments.length === 0)
      throw new TypeError(`${prefix}1 argument required, but only 0 present.`);
    if (!extendable.of(this).isActive)
      throw new DOMException(
        `${prefix}The event handler is already finished.`,
        "InvalidStateError",
      );
    if (slot.response != null)
      throw new DOMException(
        `${prefix}respondWith() was already called.`,
        "InvalidStateError",
      );
    slot.response = Promise.resolve(response);
    this.waitUntil(slot.response);
  }
}
idl(FetchEvent);

type FetchRequest = {
  url: string;
  method: string;
  headers: Array<[string, string]>;
  body: ArrayBuffer | null;
  mode: RequestMode;
  credentials: RequestCredentials;
  cache: RequestCache;
  redirect: RequestRedirect;
  referrer: string;
  referrerPolicy: ReferrerPolicy;
  clientId: string;
};

type Pump = {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  wanted: number;
  wake: () => void;
};

const pumps = new Map<number, Pump>();

function pull(id: number): void {
  const pump = pumps.get(id);
  if (pump == null) return;
  pump.wanted++;
  pump.wake();
}

function cancel(id: number): void {
  const pump = pumps.get(id);
  if (pump == null) return;
  void Promise.allSettled([pump.reader.cancel()]);
  pull(id);
}

async function sendPieces(
  id: number,
  reader: Pump["reader"],
  isPaced: boolean,
  send: Send,
): Promise<void> {
  const pump: Pump = { reader, wanted: 1, wake: ignore };
  pumps.set(id, pump);
  try {
    for (;;) {
      if (isPaced && pump.wanted === 0)
        await new Promise<void>((resolve) => {
          pump.wake = resolve;
        });
      const { done, value } = await reader.read();
      if (done) break;
      const piece = bytesOfPiece(value);
      if (piece.byteLength === 0) continue;
      pump.wanted--;
      send(["piece", id, piece], "", [piece]);
    }
    send(["ended", id]);
  } catch (error) {
    send(["broken", id]);
    void Promise.allSettled([reader.cancel(error)]);
  } finally {
    pumps.delete(id);
  }
}

function bytesOfPiece(value: unknown): ArrayBuffer {
  if (Object.prototype.toString.call(value) !== "[object Uint8Array]")
    throw new TypeError("Received a chunk that is not a Uint8Array.");
  return new Uint8Array(value as Uint8Array).buffer;
}

async function respond(
  scope: EventTarget,
  id: number,
  init: FetchRequest,
  send: Send,
  reportError: (error: unknown) => void,
): Promise<void> {
  const hasBody = init.method !== "GET" && init.method !== "HEAD";
  const request = new Request(init.url, {
    method: init.method,
    headers: init.headers,
    body: hasBody ? init.body : null,
    mode: init.mode === "navigate" ? "same-origin" : init.mode,
    credentials: init.credentials,
    cache:
      init.cache === "only-if-cached" && init.mode !== "same-origin"
        ? "default"
        : init.cache,
    redirect: init.redirect,
    referrer: init.referrer,
    referrerPolicy: init.referrerPolicy,
  });
  const outcome = { isHandled: false };
  let finish: () => void = ignore;
  const handled = new Promise<undefined>((resolve, reject) => {
    finish = () => {
      if (outcome.isHandled) resolve(undefined);
      else
        reject(
          new DOMException(
            "The service worker didn't handle the request.",
            "NetworkError",
          ),
        );
    };
  });
  void Promise.allSettled([handled]);
  const settleHandled = (isHandled: boolean): void => {
    outcome.isHandled = isHandled;
    finish();
  };
  const event = new FetchEvent("fetch", {
    request,
    clientId: init.clientId,
    handled,
  });
  void (async () => {
    await dispatchExtendable(scope, event, reportError);
    send(["done", id, true]);
  })();
  const { response } = fetchSlots.of(event);
  if (response == null) {
    send(["fetched", id, { kind: "fallback" }]);
    settleHandled(false);
    return;
  }
  try {
    const value = await response;
    if (
      !(value instanceof Response) ||
      value.type === "error" ||
      value.bodyUsed
    )
      throw new TypeError("Failed to fetch");
    const origin = bodyOriginOf(value);
    const reader = origin === "whole" ? null : value.body?.getReader();
    const body =
      reader == null && value.body != null ? await value.arrayBuffer() : null;
    send(
      [
        "fetched",
        id,
        {
          kind: "response",
          status: value.status,
          statusText: value.statusText,
          headers: [...value.headers],
          received: receivedHeaders(value),
          body,
          isStreamed: reader != null,
          url: value.url,
          redirected: value.redirected,
          redirect: redirectTargetOf(value),
        },
      ],
      "",
      body == null ? [] : [body],
    );
    settleHandled(true);
    if (reader != null)
      await sendPieces(id, reader, origin !== "network", send);
  } catch {
    send(["fetched", id, { kind: "error" }]);
    settleHandled(false);
  }
}

function ignore(): void {}

type NotificationEventInit = EventInit & {
  notification?: unknown;
  action?: string;
  reply?: string | null;
};

const notificationSlots = slotted<{
  notification: Notification;
  action: string;
  reply: string | null;
}>();

export class NotificationEvent extends ExtendableEvent {
  constructor(type: string, init?: NotificationEventInit) {
    if (arguments.length < 2)
      throw missingArguments("NotificationEvent", 2, arguments.length);
    if (init?.notification === undefined)
      throw new TypeError(
        "Failed to construct 'NotificationEvent': Failed to read the 'notification' property from 'NotificationEventInit': Required member is undefined.",
      );
    if (!(init.notification instanceof Notification))
      throw new TypeError(
        "Failed to construct 'NotificationEvent': Failed to read the 'notification' property from 'NotificationEventInit': Failed to convert value to 'Notification'.",
      );
    super(type, init);
    notificationSlots.slots.set(this, {
      notification: init.notification,
      action: init.action ?? "",
      reply: init.reply ?? null,
    });
  }

  get notification(): Notification {
    return notificationSlots.slot(this).notification;
  }

  get action(): string {
    return notificationSlots.slot(this).action;
  }

  get reply(): string | null {
    return notificationSlots.slot(this).reply;
  }
}
idl(NotificationEvent);

function notificationEvents(): Record<
  string,
  (init: Record<string, unknown>) => NotificationEvent
> {
  const make =
    (type: string) =>
    (init: Record<string, unknown>): NotificationEvent =>
      new NotificationEvent(type, {
        notification: notificationOf(init.record as NotificationRecord),
        action: String(init.action ?? ""),
      });
  return {
    notificationclick: make("notificationclick"),
    notificationclose: make("notificationclose"),
  };
}

function syncTag(owner: string, args: Array<unknown>): string {
  if (args.length < 2) throw missingArguments(owner, 2, args.length);
  const init = args[1];
  const tag: unknown =
    init == null ? undefined : Reflect.get(new Object(init), "tag");
  if (tag === undefined)
    throw new TypeError(
      `Failed to construct '${owner}': Failed to read the 'tag' property from '${owner}Init': Required member is undefined.`,
    );
  return String(tag);
}

const syncSlots = slotted<{ tag: string; isLastChance: boolean }>();

export class SyncEvent extends ExtendableEvent {
  constructor(
    ...args: [
      type: string,
      init: EventInit & { tag: string; lastChance?: boolean },
    ]
  ) {
    const tag = syncTag("SyncEvent", args);
    super(...args);
    syncSlots.slots.set(this, {
      tag,
      isLastChance: Boolean(args[1].lastChance),
    });
  }

  get tag(): string {
    return syncSlots.slot(this).tag;
  }

  get lastChance(): boolean {
    return syncSlots.slot(this).isLastChance;
  }
}
idl(SyncEvent);

const periodicSlots = slotted<{ tag: string }>();

export class PeriodicSyncEvent extends ExtendableEvent {
  constructor(...args: [type: string, init: EventInit & { tag: string }]) {
    const tag = syncTag("PeriodicSyncEvent", args);
    super(...args);
    periodicSlots.slots.set(this, { tag });
  }

  get tag(): string {
    return periodicSlots.slot(this).tag;
  }
}
idl(PeriodicSyncEvent);

const cookieChanges = new WeakMap<
  object,
  { changed: ReadonlyArray<object>; deleted: ReadonlyArray<object> }
>();

export class ExtendableCookieChangeEvent extends ExtendableEvent {
  constructor(type: string, init?: unknown) {
    if (arguments.length === 0)
      throw missingArguments("ExtendableCookieChangeEvent", 1, 0);
    const where = "Failed to construct 'ExtendableCookieChangeEvent': ";
    const initType = "ExtendableCookieChangeEventInit";
    if (init != null && typeof init !== "object" && typeof init !== "function")
      throw new TypeError(
        `${where}The provided value is not of type '${initType}'.`,
      );
    const options = (init ?? {}) as Record<string, unknown>;
    super(type, options);
    cookieChanges.set(this, {
      changed: cookieList(options.changed, "changed", where, initType),
      deleted: cookieList(options.deleted, "deleted", where, initType),
    });
  }

  get changed(): ReadonlyArray<object> {
    const found = cookieChanges.get(this);
    if (found == null) throw illegal();
    return found.changed;
  }

  get deleted(): ReadonlyArray<object> {
    const found = cookieChanges.get(this);
    if (found == null) throw illegal();
    return found.deleted;
  }
}
idl(ExtendableCookieChangeEvent);
Object.defineProperty(ExtendableCookieChangeEvent, "length", { value: 1 });

type PushEventInit = EventInit & { data?: unknown };

const pushSlots = slotted<{ data: PushMessageData | null }>();

export class PushEvent extends ExtendableEvent {
  constructor(type: string, init?: PushEventInit) {
    if (arguments.length === 0) throw missingArguments("PushEvent", 1, 0);
    super(type, init);
    pushSlots.slots.set(this, { data: pushData(init?.data) });
  }

  get data(): PushMessageData | null {
    return pushSlots.slot(this).data;
  }
}
idl(PushEvent);

type PushSubscriptionChangeEventInit = EventInit & {
  newSubscription?: PushSubscription | null;
  oldSubscription?: PushSubscription | null;
};

const changeSlots = slotted<{
  newSubscription: PushSubscription | null;
  oldSubscription: PushSubscription | null;
}>();

export class PushSubscriptionChangeEvent extends ExtendableEvent {
  constructor(type: string, init?: PushSubscriptionChangeEventInit) {
    if (arguments.length === 0)
      throw missingArguments("PushSubscriptionChangeEvent", 1, 0);
    super(type, init);
    changeSlots.slots.set(this, {
      newSubscription: init?.newSubscription ?? null,
      oldSubscription: init?.oldSubscription ?? null,
    });
  }

  get newSubscription(): PushSubscription | null {
    return changeSlots.slot(this).newSubscription;
  }

  get oldSubscription(): PushSubscription | null {
    return changeSlots.slot(this).oldSubscription;
  }
}
idl(PushSubscriptionChangeEvent);

const backgroundFetchKeys = new WeakMap<BackgroundFetchRegistration, string>();

const backgroundFetchSlots = slotted<{
  registration: BackgroundFetchRegistration;
  isCalled: boolean;
  backend: BackgroundFetchBackend | null;
}>();

export class BackgroundFetchEvent extends ExtendableEvent {
  constructor(...args: Array<unknown>) {
    const name =
      new.target === BackgroundFetchUpdateUIEvent
        ? "BackgroundFetchUpdateUIEvent"
        : "BackgroundFetchEvent";
    if (args.length < 2) throw missingArguments(name, 2, args.length);
    const init = args[1];
    const registration: unknown =
      init == null ? undefined : Reflect.get(new Object(init), "registration");
    const prefix = `Failed to construct '${name}': Failed to read the 'registration' property from 'BackgroundFetchEventInit': `;
    if (registration === undefined)
      throw new TypeError(`${prefix}Required member is undefined.`);
    if (!(registration instanceof BackgroundFetchRegistration))
      throw new TypeError(
        `${prefix}Failed to convert value to 'BackgroundFetchRegistration'.`,
      );
    super(String(args[0]), init as EventInit);
    backgroundFetchSlots.slots.set(this, {
      registration,
      isCalled: false,
      backend: null,
    });
  }

  get registration(): BackgroundFetchRegistration {
    return backgroundFetchSlots.slot(this).registration;
  }
}
idl(BackgroundFetchEvent);

export class BackgroundFetchUpdateUIEvent extends BackgroundFetchEvent {
  async updateUI(options: unknown = {}): Promise<void> {
    const slot = backgroundFetchSlots.slot(this);
    const prefix =
      "Failed to execute 'updateUI' on 'BackgroundFetchUpdateUIEvent': ";
    const extended = extendable.of(this);
    if (!extended.isActive && extended.promises.size === 0)
      throw new DOMException(
        `${prefix}ExtendableEvent is no longer active.`,
        "InvalidStateError",
      );
    if (slot.isCalled)
      throw new DOMException(
        `${prefix}updateUI may only be called once.`,
        "InvalidStateError",
      );
    slot.isCalled = true;
    const ui = uiOptionsOf(options, "BackgroundFetchUIOptions", prefix);
    const key = backgroundFetchKeys.get(slot.registration);
    if (key != null && slot.backend != null)
      await slot.backend.updateUI(key, ui);
  }
}
idl(BackgroundFetchUpdateUIEvent);

function backgroundFetchEvents(
  backend: BackgroundFetchBackend,
): Record<string, (init: Record<string, unknown>) => Event> {
  const make =
    (type: string, isUpdatable: boolean) =>
    (init: Record<string, unknown>): Event => {
      const info = init.registration as BackgroundFetchInfo;
      const registration = registrationOf(info, backend);
      backgroundFetchKeys.set(registration, info.key);
      const event = isUpdatable
        ? new BackgroundFetchUpdateUIEvent(type, { registration })
        : new BackgroundFetchEvent(type, { registration });
      backgroundFetchSlots.slot(event).backend = backend;
      return event;
    };
  return {
    backgroundfetchsuccess: make("backgroundfetchsuccess", true),
    backgroundfetchfail: make("backgroundfetchfail", true),
    backgroundfetchabort: make("backgroundfetchabort", false),
    backgroundfetchclick: make("backgroundfetchclick", false),
  };
}

const clientSlots = slotted<ClientInfo>();

export class Client {
  constructor(token?: symbol, info?: ClientInfo) {
    if (token !== INTERNAL || info == null) throw constructError("Client");
    clientSlots.slots.set(this, { ...info });
  }

  get url(): string {
    return clientSlots.slot(this).url;
  }

  get frameType(): string {
    return clientSlots.slot(this).frameType;
  }

  get id(): string {
    return clientSlots.slot(this).id;
  }

  get type(): string {
    return clientSlots.slot(this).type;
  }

  postMessage(message: unknown, options?: unknown): void {
    const { id } = clientSlots.slot(this);
    if (arguments.length === 0) throw missingArguments("Client", 1, 0);
    const prefix = "Failed to execute 'postMessage' on 'Client': ";
    const transfer = transferList(options, prefix);
    channel.send?.(["post", id, message], prefix, transfer);
  }
}
idl(Client);

export class WindowClient extends Client {
  get visibilityState(): string {
    return clientSlots.slot(this).visibilityState;
  }

  get focused(): boolean {
    return clientSlots.slot(this).focused;
  }

  get ancestorOrigins(): ReadonlyArray<string> {
    clientSlots.slot(this);
    return Object.freeze([]);
  }

  async focus(): Promise<WindowClient> {
    const { id } = clientSlots.slot(this);
    return clientOf((await call("focus", id)) as ClientInfo) as WindowClient;
  }

  async navigate(url: unknown): Promise<WindowClient | null> {
    const { id } = clientSlots.slot(this);
    if (arguments.length === 0) throw missingArguments("WindowClient", 1, 0);
    const info = (await call("navigate", id, String(url))) as ClientInfo | null;
    return info == null ? null : (clientOf(info) as WindowClient);
  }
}
idl(WindowClient);

export function clientOf(info: ClientInfo): Client {
  return info.type === "window"
    ? new WindowClient(INTERNAL, info)
    : new Client(INTERNAL, info);
}

export class Clients {
  constructor(token?: symbol) {
    if (token !== INTERNAL) throw constructError("Clients");
  }

  async get(id: unknown): Promise<Client | undefined> {
    if (arguments.length === 0) throw missingArguments("Clients", 1, 0);
    const info = (await call("get", String(id))) as ClientInfo | null;
    return info == null ? undefined : clientOf(info);
  }

  async matchAll(options: unknown = {}): Promise<Array<Client>> {
    const raw = (options ?? {}) as Record<string, unknown>;
    const type = String(raw.type ?? "window");
    if (!["window", "worker", "sharedworker", "all"].includes(type))
      throw new TypeError(
        `Failed to execute 'matchAll' on 'Clients': Failed to read the 'type' property from 'ClientQueryOptions': The provided value '${type}' is not a valid enum value of type ClientType.`,
      );
    const found = (await call(
      "matchAll",
      raw.includeUncontrolled === true,
      type,
    )) as Array<ClientInfo>;
    return found.map((info) => clientOf(info));
  }

  async openWindow(url: unknown): Promise<WindowClient | null> {
    if (arguments.length === 0) throw missingArguments("Clients", 1, 0);
    const info = (await call("openWindow", String(url))) as ClientInfo | null;
    return info == null ? null : (clientOf(info) as WindowClient);
  }

  async claim(): Promise<void> {
    await call("claim");
  }
}
idl(Clients);

export type ServiceScope = {
  realm: ServiceRealm;
  cookieStore: CookieStore;
  clients: Clients;
  registration: object;
  serviceWorker: object;
  skipWaiting: () => Promise<void>;
  receive: (opened: { data: unknown; ports: Array<MessagePort> }) => void;
};

export type ServiceSetup = {
  scope: EventTarget;
  info: RegistrationInfo;
  worker: VersionInfo;
  permission: NotificationPermission;
  send: Send;
  reportError: (error: unknown) => void;
  events: Record<string, (init: Record<string, unknown>) => Event>;
};

export async function dispatchExtendable(
  target: EventTarget,
  event: ExtendableEvent,
  reportError: (error: unknown) => void,
): Promise<Outcome> {
  const slot = extendable.of(event);
  trust(event);
  slot.isActive = true;
  try {
    dispatch(target, event);
    const handler: unknown = Reflect.get(globalThis, `on${event.type}`);
    if (typeof handler === "function") handler.call(globalThis, event);
  } catch (error) {
    listenerFailures.count += 1;
    reportError(error);
  } finally {
    slot.isActive = false;
  }
  return settle(slot.promises);
}

type Outcome = "fulfilled" | "rejected";

async function settle(promises: Set<Promise<unknown>>): Promise<Outcome> {
  let outcome: Outcome = "fulfilled";
  while (promises.size > 0) {
    const results = await Promise.allSettled(promises);
    for (const result of results)
      if (result.status === "rejected") outcome = "rejected";
    await Promise.resolve();
  }
  return outcome;
}

export function serviceScope({
  scope,
  info,
  worker,
  permission,
  send,
  reportError,
  events,
}: ServiceSetup): ServiceScope {
  channel.send = send;
  const notifications = { permission };
  setNotificationBackend({
    permission: () =>
      notifications.permission === "default"
        ? "denied"
        : notifications.permission,
    close: (id) => {
      void call("closeNotification", id);
    },
  });
  const backgroundFetch: BackgroundFetchBackend = {
    fetch: async () => {
      throw new TypeError("Background fetch is unavailable in workers.");
    },
    get: async (target, id) =>
      call(
        "backgroundFetchGet",
        target,
        id,
      ) as Promise<BackgroundFetchInfo | null>,
    ids: async (target) =>
      call("backgroundFetchIds", target) as Promise<Array<string>>,
    abort: async (key) => call("backgroundFetchAbort", key) as Promise<boolean>,
    response: async (key, index) =>
      call("backgroundFetchResponse", key, index) as Promise<ResponseWire>,
    updateUI: async (key, options) => {
      await call("backgroundFetchUpdateUI", key, options);
    },
  };
  const allEvents = { ...events, ...backgroundFetchEvents(backgroundFetch) };
  const realm = new ServiceRealm({
    postMessage: (worker, message, transfer, prefix) => {
      send(["postWorker", worker, message], prefix, transfer);
    },
    update: async (target) => {
      await call("update", target);
    },
    unregister: async (target) =>
      call("unregister", target) as Promise<boolean>,
    preload: async (target, change) =>
      call("preload", target, change) as Promise<{
        enabled: boolean;
        headerValue: string;
      }>,
    showNotification: async (target, record) => {
      await call("showNotification", target, record);
    },
    getNotifications: async (target, tag, isTriggered) =>
      call("getNotifications", target, tag, isTriggered) as Promise<
        Array<NotificationRecord>
      >,
    push: {
      subscribe: async (target, options) =>
        call("pushSubscribe", target, options) as Promise<SubscriptionRecord>,
      getSubscription: async (target) =>
        call("pushSubscription", target) as Promise<SubscriptionRecord | null>,
      unsubscribe: async (target) =>
        call("pushUnsubscribe", target) as Promise<boolean>,
      permissionState: async () =>
        call("pushPermission") as Promise<PermissionState>,
    },
    backgroundFetch,
    cookies: {
      subscribe: async (target, list) => {
        await call("cookieSubscribe", target, list);
      },
      subscriptions: async (target) =>
        call("cookieSubscriptions", target) as Promise<
          Array<CookieSubscription>
        >,
      unsubscribe: async (target, list) => {
        await call("cookieUnsubscribe", target, list);
      },
    },
    isWorker: true,
    sync: {
      register: async (target, tag) => {
        await call("syncRegister", target, tag);
      },
      tags: async (target) =>
        call("syncTags", target) as Promise<Array<string>>,
      registerPeriodic: async (target, tag, minInterval) => {
        await call("periodicSyncRegister", target, tag, minInterval);
      },
      periodicTags: async (target) =>
        call("periodicSyncTags", target) as Promise<Array<string>>,
      unregisterPeriodic: async (target, tag) => {
        await call("periodicSyncUnregister", target, tag);
      },
    },
  });
  const registration = realm.registration(info);
  const serviceWorker = realm.worker(worker);
  const receive = ({
    data,
    ports,
  }: {
    data: unknown;
    ports: Array<MessagePort>;
  }): void => {
    if (!Array.isArray(data)) return;
    const [op, ...rest] = data as Array<unknown>;
    switch (op) {
      case "result": {
        const [callId, isOk, value] = rest;
        const waiting = pending.get(Number(callId));
        pending.delete(Number(callId));
        if (isOk === true) waiting?.resolve(value);
        else waiting?.reject(failure(value as CallFailure));
        break;
      }
      case "permission": {
        notifications.permission = rest[0] as NotificationPermission;
        break;
      }
      case "registration": {
        realm.apply(rest[0] as RegistrationInfo);
        break;
      }
      case "state": {
        realm.setState(Number(rest[0]), rest[1] as WorkerState);
        break;
      }
      case "backgroundFetch": {
        applyBackgroundFetch(rest[0] as BackgroundFetchInfo);
        break;
      }
      case "updatefound": {
        realm.updateFound(String(rest[0]));
        break;
      }
      case "message": {
        const [source, message, origin, eventId] = rest;
        const event = new ExtendableMessageEvent("message", {
          data: message,
          origin: String(origin),
          source: clientOf(source as ClientInfo),
          ports,
        });
        void (async () => {
          await dispatchExtendable(scope, event, reportError);
          send(["done", eventId, true]);
        })();
        break;
      }
      case "fetch": {
        const [fetchId, init] = rest;
        void respond(
          scope,
          Number(fetchId),
          init as FetchRequest,
          send,
          reportError,
        );
        break;
      }
      case "pull": {
        pull(Number(rest[0]));
        break;
      }
      case "cancel": {
        cancel(Number(rest[0]));
        break;
      }
      case "event": {
        const [eventId, type, init] = rest;
        const make = allEvents[String(type)];
        const event =
          make == null
            ? new ExtendableEvent(String(type))
            : make((init ?? {}) as Record<string, unknown>);
        void (async () => {
          const failures = listenerFailures.count;
          const settled = dispatchExtendable(
            scope,
            event as ExtendableEvent,
            reportError,
          );
          const hasThrown = listenerFailures.count !== failures;
          const outcome = await settled;
          if (event instanceof BackgroundFetchEvent)
            closeRecords(event.registration);
          send(["done", eventId, outcome === "fulfilled", hasThrown]);
        })();
        break;
      }
      default:
    }
  };
  return {
    realm,
    cookieStore: createCookieStore(() => info.scope, {
      list: async (url) => String(await call("cookieList", url)),
      write: async (url, line) => {
        await call("cookieWrite", url, line);
      },
      isWorker: true,
    }),
    clients: new Clients(INTERNAL),
    registration,
    serviceWorker: serviceWorker ?? {},
    skipWaiting: async () => {
      await call("skipWaiting");
    },
    receive,
  };
}

export function serviceEvents(): Record<
  string,
  (init: Record<string, unknown>) => Event
> {
  return {
    install: () => new InstallEvent("install"),
    activate: () => new ExtendableEvent("activate"),
    push: (init) => new PushEvent("push", { data: init.data ?? undefined }),
    sync: (init) =>
      new SyncEvent("sync", {
        tag: String(init.tag),
        lastChance: init.lastChance === true,
      }),
    periodicsync: (init) =>
      new PeriodicSyncEvent("periodicsync", { tag: String(init.tag) }),
    cookiechange: (init) =>
      new ExtendableCookieChangeEvent("cookiechange", {
        changed: init.changed,
        deleted: init.deleted,
      }),
    ...notificationEvents(),
  };
}

export const serviceScopeInterfaces = {
  BackgroundFetchEvent,
  BackgroundFetchUpdateUIEvent,
  Client,
  Clients,
  CookieStore,
  ExtendableCookieChangeEvent,
  ExtendableEvent,
  ExtendableMessageEvent,
  FetchEvent,
  InstallEvent,
  NotificationEvent,
  PeriodicSyncEvent,
  PushEvent,
  PushMessageData,
  PushSubscriptionChangeEvent,
  SyncEvent,
  WindowClient,
};
