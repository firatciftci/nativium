import type { BackgroundFetchBackend } from "./background-fetch-objects.ts";
import type { CookieBackend } from "./cookie-subscriptions.ts";
import type { NotificationRecord } from "./notification-objects.ts";
import type { PushBackend } from "./push-objects.ts";
import type { SyncBackend } from "./sync-objects.ts";
import {
  BackgroundFetchManager,
  BackgroundFetchRecord,
  BackgroundFetchRegistration,
  createBackgroundFetchManager,
} from "./background-fetch-objects.ts";
import { transferList } from "./clone.ts";
import {
  CookieStoreManager,
  createCookieStoreManager,
} from "./cookie-subscriptions.ts";
import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  missingArguments,
  trust,
  withEventHandlers,
} from "./events.ts";
import { idl, slotted } from "./idl.ts";
import {
  checkDraft,
  draftOf,
  noActiveWorker,
  Notification,
  notificationOf,
  TimestampTrigger,
} from "./notification-objects.ts";
import {
  createPushManager,
  PushManager,
  PushSubscription,
  PushSubscriptionOptions,
} from "./push-objects.ts";
import {
  createSyncManagers,
  PeriodicSyncManager,
  SyncManager,
} from "./sync-objects.ts";

export type WorkerState =
  | "parsed"
  | "installing"
  | "installed"
  | "activating"
  | "activated"
  | "redundant";

export type VersionInfo = { id: number; scriptURL: string; state: WorkerState };

export type RegistrationInfo = {
  scope: string;
  updateViaCache: string;
  installing: VersionInfo | null;
  waiting: VersionInfo | null;
  active: VersionInfo | null;
};

export type ServiceBackend = {
  postMessage: (
    worker: number,
    message: unknown,
    transfer: Array<unknown>,
    prefix: string,
  ) => void;
  update: (scope: string) => Promise<void>;
  unregister: (scope: string) => Promise<boolean>;
  preload: (
    scope: string,
    change: { isEnabled?: boolean; header?: string },
  ) => Promise<{ enabled: boolean; headerValue: string }>;
  showNotification: (
    scope: string,
    record: NotificationRecord,
  ) => Promise<void>;
  getNotifications: (
    scope: string,
    tag: string,
    isTriggered: boolean,
  ) => Promise<Array<NotificationRecord>>;
  push: PushBackend;
  sync: SyncBackend;
  backgroundFetch: BackgroundFetchBackend;
  cookies: CookieBackend;
  isWorker?: boolean;
};

const INTERNAL = Symbol("service-worker");

function constructError(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

const workers = slotted<{
  realm: ServiceRealm;
  id: number;
  scriptURL: string;
  state: WorkerState;
}>();

export class ServiceWorker extends EventTarget {
  declare onstatechange: ((event: Event) => void) | null;
  declare onerror: ((event: Event) => void) | null;

  constructor(token?: symbol, realm?: ServiceRealm, info?: VersionInfo) {
    super();
    if (token !== INTERNAL || realm == null || info == null)
      throw constructError("ServiceWorker");
    workers.slots.set(this, { realm, ...info });
  }

  get scriptURL(): string {
    return workers.slot(this).scriptURL;
  }

  get state(): WorkerState {
    return workers.slot(this).state;
  }

  postMessage(message: unknown, options?: unknown): void {
    if (arguments.length === 0) throw missingArguments("ServiceWorker", 1, 0);
    const slot = workers.slot(this);
    const prefix = "Failed to execute 'postMessage' on 'ServiceWorker': ";
    if (slot.state === "redundant")
      throw new DOMException(
        `${prefix}The ServiceWorker is redundant.`,
        "InvalidStateError",
      );
    slot.realm.backend.postMessage(
      slot.id,
      message,
      transferList(options, prefix),
      prefix,
    );
  }
}
withEventHandlers(ServiceWorker, ["statechange", "error"]);
idl(ServiceWorker);

const preloads = slotted<{ realm: ServiceRealm; scope: string }>();

export class NavigationPreloadManager {
  constructor(token?: symbol, realm?: ServiceRealm, scope?: string) {
    if (token !== INTERNAL || realm == null || scope == null)
      throw constructError("NavigationPreloadManager");
    preloads.slots.set(this, { realm, scope });
  }

  async enable(): Promise<void> {
    const { realm, scope } = preloads.slot(this);
    await realm.backend.preload(scope, { isEnabled: true });
  }

  async disable(): Promise<void> {
    const { realm, scope } = preloads.slot(this);
    await realm.backend.preload(scope, { isEnabled: false });
  }

  async setHeaderValue(value: unknown): Promise<void> {
    const { realm, scope } = preloads.slot(this);
    if (arguments.length === 0)
      throw missingArguments("NavigationPreloadManager", 1, 0);
    const header = String(value);
    if (!/^[\t\u{20}-\u{7E}\u{80}-\u{FF}]*$/u.test(header))
      throw new TypeError(
        "Failed to execute 'setHeaderValue' on 'NavigationPreloadManager': The string provided cannot be used as a header value.",
      );
    await realm.backend.preload(scope, { header });
  }

  async getState(): Promise<{ enabled: boolean; headerValue: string }> {
    const { realm, scope } = preloads.slot(this);
    return realm.backend.preload(scope, {});
  }
}
idl(NavigationPreloadManager);

const registrations = slotted<{
  realm: ServiceRealm;
  info: RegistrationInfo;
  preload: NavigationPreloadManager;
  push: PushManager;
  sync: SyncManager;
  periodicSync: PeriodicSyncManager;
  backgroundFetch: BackgroundFetchManager;
  cookies: CookieStoreManager;
}>();

export class ServiceWorkerRegistration extends EventTarget {
  declare onupdatefound: ((event: Event) => void) | null;

  constructor(token?: symbol, realm?: ServiceRealm, info?: RegistrationInfo) {
    super();
    if (token !== INTERNAL || realm == null || info == null)
      throw constructError("ServiceWorkerRegistration");
    const isActive = (): boolean =>
      registrations.slot(this).info.active != null;
    registrations.slots.set(this, {
      realm,
      info,
      preload: new NavigationPreloadManager(INTERNAL, realm, info.scope),
      push: createPushManager(info.scope, realm.backend.push, isActive),
      ...createSyncManagers(info.scope, realm.backend.sync, isActive),
      backgroundFetch: createBackgroundFetchManager(
        info.scope,
        realm.backend.backgroundFetch,
        isActive,
        realm.backend.isWorker === true,
      ),
      cookies: createCookieStoreManager(info.scope, realm.backend.cookies),
    });
  }

  get installing(): ServiceWorker | null {
    const { realm, info } = registrations.slot(this);
    return realm.worker(info.installing);
  }

  get waiting(): ServiceWorker | null {
    const { realm, info } = registrations.slot(this);
    return realm.worker(info.waiting);
  }

  get active(): ServiceWorker | null {
    const { realm, info } = registrations.slot(this);
    return realm.worker(info.active);
  }

  get navigationPreload(): NavigationPreloadManager {
    return registrations.slot(this).preload;
  }

  get pushManager(): PushManager {
    return registrations.slot(this).push;
  }

  get sync(): SyncManager {
    return registrations.slot(this).sync;
  }

  get periodicSync(): PeriodicSyncManager {
    return registrations.slot(this).periodicSync;
  }

  get backgroundFetch(): BackgroundFetchManager {
    return registrations.slot(this).backgroundFetch;
  }

  get cookies(): CookieStoreManager {
    return registrations.slot(this).cookies;
  }

  get scope(): string {
    return registrations.slot(this).info.scope;
  }

  get updateViaCache(): string {
    return registrations.slot(this).info.updateViaCache;
  }

  async update(): Promise<ServiceWorkerRegistration> {
    const { realm, info } = registrations.slot(this);
    await realm.backend.update(info.scope);
    return this;
  }

  async unregister(): Promise<boolean> {
    const { realm, info } = registrations.slot(this);
    return realm.backend.unregister(info.scope);
  }

  async showNotification(
    title: unknown,
    ...rest: Array<unknown>
  ): Promise<void> {
    const { realm, info } = registrations.slot(this);
    const location: unknown = Reflect.get(globalThis, "location");
    const draft = draftOf(
      arguments.length === 0 ? [] : [title, ...rest],
      location == null ? info.scope : String(location),
    );
    if (info.active == null) throw noActiveWorker();
    const data = checkDraft(draft, Notification.permission);
    await realm.backend.showNotification(info.scope, {
      ...draft,
      data,
      id: "",
      scope: info.scope,
    });
  }

  async getNotifications(filter: unknown = {}): Promise<Array<Notification>> {
    const { realm, info } = registrations.slot(this);
    const source = filter == null ? {} : new Object(filter);
    const isTriggered = Boolean(Reflect.get(source, "includeTriggered"));
    const tag: unknown = Reflect.get(source, "tag");
    const records = await realm.backend.getNotifications(
      info.scope,
      tag === undefined ? "" : String(tag),
      isTriggered,
    );
    return records.map((record) => notificationOf(record));
  }
}
withEventHandlers(ServiceWorkerRegistration, ["updatefound"]);
idl(ServiceWorkerRegistration);

export function registrationScope(
  registration: ServiceWorkerRegistration,
): string {
  return registrations.slot(registration).info.scope;
}

export function workerId(worker: ServiceWorker): number {
  return workers.slot(worker).id;
}

export class ServiceRealm {
  readonly #workers = new Map<number, ServiceWorker>();
  readonly #registrations = new Map<string, ServiceWorkerRegistration>();
  readonly backend: ServiceBackend;

  constructor(backend: ServiceBackend) {
    this.backend = backend;
  }

  worker(info: VersionInfo | null): ServiceWorker | null {
    if (info == null) return null;
    let worker = this.#workers.get(info.id);
    if (worker == null) {
      worker = new ServiceWorker(INTERNAL, this, info);
      this.#workers.set(info.id, worker);
    }
    return worker;
  }

  registration(info: RegistrationInfo): ServiceWorkerRegistration {
    let registration = this.#registrations.get(info.scope);
    if (registration == null) {
      registration = new ServiceWorkerRegistration(INTERNAL, this, { ...info });
      this.#registrations.set(info.scope, registration);
    } else this.apply(info);
    return registration;
  }

  forget(scope: string): void {
    this.#registrations.delete(scope);
  }

  apply(info: RegistrationInfo): void {
    const registration = this.#registrations.get(info.scope);
    if (registration == null) return;
    const slot = registrations.slot(registration);
    slot.info = { ...info };
    for (const version of [info.installing, info.waiting, info.active])
      if (version != null) this.worker(version);
  }

  setState(id: number, state: WorkerState): void {
    const worker = this.#workers.get(id);
    if (worker == null) return;
    const slot = workers.slot(worker);
    if (slot.state === state) return;
    slot.state = state;
    const event = new Event("statechange");
    trust(event);
    dispatch(worker, event);
    if (state === "redundant") this.#workers.delete(id);
  }

  updateFound(scope: string): void {
    const registration = this.#registrations.get(scope);
    if (registration == null) return;
    const event = new Event("updatefound");
    trust(event);
    dispatch(registration, event);
  }
}

export function serviceObjects(): Record<string, unknown> {
  return {
    BackgroundFetchManager,
    BackgroundFetchRecord,
    BackgroundFetchRegistration,
    CookieStoreManager,
    ServiceWorker,
    ServiceWorkerRegistration,
    NavigationPreloadManager,
    Notification,
    PushManager,
    PushSubscription,
    PushSubscriptionOptions,
    SyncManager,
    PeriodicSyncManager,
    TimestampTrigger,
  };
}
