import type { UIOptions } from "./background-fetch-objects.ts";
import type { StoredFetch } from "./background-fetch-store.ts";
import type { BackgroundFetchState } from "./background-fetch.native.ts";
import type { EngineRecords, RecordStore } from "./engine-records.ts";
import type {
  NotificationToShow,
  StoredNotification,
} from "./notification-objects.ts";
import type { ShownNotification } from "./notifications.native.ts";
import type {
  PushBudget,
  StoredSubscription,
  VisibilityHost,
} from "./push-objects.ts";
import type { CallFailure } from "./service-worker-scope.ts";
import {
  applySnapshot,
  FETCH_KEY,
  fetchClaim,
  fetchRecords,
  infoOf,
  responseOf,
  resultEvent,
} from "./background-fetch-store.ts";
import { didRunClaimed } from "./engine-records.ts";
import { DOMException } from "./events.ts";
import {
  fromBase64,
  notificationRequest,
  storedNotification,
  storedRecord,
} from "./notification-objects.ts";
import { decryptPush, enforceUserVisible } from "./push-objects.ts";
import { runDueSyncs, SYNC_KEY } from "./sync.ts";

export type LocalService =
  | {
      kind: "push";
      origin: string;
      subscription: StoredSubscription;
      payload: string;
      hasOriginal?: boolean;
    }
  | { kind: "wake"; origin: string; scope: string }
  | {
      kind: "fetch";
      origin: string;
      scope: string;
      key: string;
      state: BackgroundFetchState;
    };

type ServiceHost = {
  show: (request: string, done: (error: string | null) => void) => void;
  shown: (done: (list: string) => void) => void;
  close: (keys: string) => void;
  load: (key: string) => string | null;
  save: (key: string, value: string | null) => void;
  swap: (key: string, from: string | null, to: string | null) => boolean;
  body: (key: string, index: number) => ArrayBuffer | null;
  finish: (isDone: boolean) => void;
};

type Context = {
  local: LocalService;
  fetches: EngineRecords<Array<StoredFetch>>;
};

type Receive = (opened: { data: unknown; ports: Array<never> }) => void;

const PUSH_EVENT = 1;
const BUDGET_KEY = "nativium:push-budget";

function serviceHost(): ServiceHost {
  return (
    globalThis as typeof globalThis & {
      __nativium: { serviceHost: ServiceHost };
    }
  ).__nativium.serviceHost;
}

async function shown(): Promise<Array<StoredNotification>> {
  const list = await new Promise<string>((resolve) => {
    serviceHost().shown(resolve);
  });
  const out: Array<StoredNotification> = [];
  for (const { record } of JSON.parse(list) as Array<ShownNotification>)
    if (record !== "") out.push(JSON.parse(record) as StoredNotification);
  return out;
}

async function show(request: string): Promise<void> {
  const error = await new Promise<string | null>((resolve) => {
    serviceHost().show(request, resolve);
  });
  if (error != null) throw new TypeError(error);
}

const visibility: VisibilityHost = {
  shownCount: async () => {
    const list = await new Promise<string>((resolve) => {
      serviceHost().shown(resolve);
    });
    return (JSON.parse(list) as Array<ShownNotification>).length;
  },
  loadBudget: () => {
    const text = serviceHost().load(BUDGET_KEY);
    return text == null ? null : (JSON.parse(text) as PushBudget);
  },
  saveBudget: (budget) => {
    serviceHost().save(BUDGET_KEY, JSON.stringify(budget));
  },
  show: async (request) => show(JSON.stringify(request)),
  close: (key) => {
    serviceHost().close(JSON.stringify([key]));
  },
};

function notFound(): TypeError {
  return new TypeError("The client was not found.");
}

function serviceRecords(key: string): RecordStore {
  return {
    load: () => serviceHost().load(key),
    swap: (from, to) => serviceHost().swap(key, from, to),
  };
}

function storedFetches({ fetches }: Context): Array<StoredFetch> {
  return fetches.current() ?? [];
}

function pendingFetch(
  context: Context,
  isMatch: (stored: StoredFetch) => boolean,
): Array<StoredFetch> {
  return storedFetches(context).filter(
    (stored) => !stored.isDispatched && isMatch(stored),
  );
}

const CALLS: Record<
  string,
  (context: Context, ...args: Array<unknown>) => unknown
> = {
  get: () => null,
  matchAll: () => [],
  claim: () => null,
  skipWaiting: () => null,
  openWindow: () => null,
  update: () => null,
  unregister: () => false,
  preload: () => ({ enabled: false, headerValue: "true" }),
  focus: () => {
    throw notFound();
  },
  navigate: () => {
    throw notFound();
  },
  showNotification: async (_local, scope, record) => {
    const given = record as NotificationToShow;
    await show(
      JSON.stringify(
        notificationRequest(
          storedNotification(String(scope), given),
          given.shown,
        ),
      ),
    );
    return null;
  },
  getNotifications: async (_local, scope, tag) => {
    const list = await shown();
    return list
      .filter(
        (stored) =>
          stored.scope === scope && (tag === "" || stored.tag === tag),
      )
      .map((stored) => storedRecord(stored));
  },
  closeNotification: async (_local, id) => {
    const list = await shown();
    const found = list.find((stored) => stored.id === id);
    if (found != null) serviceHost().close(JSON.stringify([found.key]));
    return null;
  },
  pushSubscribe: () => {
    throw new DOMException(
      "Registration failed - push service not available",
      "AbortError",
    );
  },
  pushSubscription: ({ local }) =>
    local.kind === "push"
      ? {
          endpoint: local.subscription.endpoint,
          applicationServerKey: fromBase64(local.subscription.key),
          p256dh: fromBase64(local.subscription.p256dh),
          auth: fromBase64(local.subscription.auth),
        }
      : null,
  pushUnsubscribe: () => false,
  pushPermission: () => "granted",
  syncTags: () => [],
  cookieSubscriptions: () => [],
  cookieList: () => "[]",
  periodicSyncTags: () => [],
  backgroundFetchGet: (context, scope, id) => {
    const found = pendingFetch(
      context,
      (stored) => stored.scope === scope && stored.id === id,
    )[0];
    return found == null ? null : infoOf(found);
  },
  backgroundFetchIds: (context, scope) =>
    pendingFetch(context, (stored) => stored.scope === scope).map(
      (stored) => stored.id,
    ),
  backgroundFetchAbort: () => false,
  backgroundFetchResponse: async (context, key, index) => {
    const stored = storedFetches(context).find((entry) => entry.key === key);
    if (stored == null)
      return { kind: "error", name: "UnknownError", message: "" };
    return responseOf(
      stored,
      Number(index),
      async () =>
        serviceHost().body(String(key), Number(index)) ?? new ArrayBuffer(0),
    );
  },
  backgroundFetchUpdateUI: (context, key, options) => {
    const { title, icons } = options as UIOptions;
    context.fetches.change((list) => {
      const stored = list.find((entry) => entry.key === key);
      if (stored == null) return;
      if (title != null) stored.title = title;
      if (icons.length > 0) stored.icon = icons[0]!.src;
    });
  },
};

async function dispatchFetch(
  { fetches }: Context,
  local: Extract<LocalService, { kind: "fetch" }>,
  isFired: (
    scope: string,
    type: string,
    init: Record<string, unknown>,
  ) => Promise<boolean>,
): Promise<void> {
  await didRunClaimed(fetchClaim(local.key), async () => {
    const started = fetches.change((list) => {
      const stored = list.find((entry) => entry.key === local.key);
      if (stored == null || stored.isDispatched) return null;
      applySnapshot(stored, local.state);
      if (stored.result === "") return null;
      stored.isDispatched = true;
      return stored;
    })?.result;
    if (started == null) return false;
    await isFired(started.scope, resultEvent(started), {
      registration: infoOf(started),
    });
    await fetches.settle((list) => {
      const stored = list.find((entry) => entry.key === local.key);
      if (stored != null) stored.recordsAvailable = false;
    });
    return true;
  });
}

async function finishPush(
  local: Extract<LocalService, { kind: "push" }>,
  isDone: boolean,
): Promise<void> {
  try {
    if (isDone || local.hasOriginal !== true)
      await enforceUserVisible(
        visibility,
        local.subscription.scope,
        local.origin,
      );
  } catch {}
  serviceHost().finish(isDone);
}

function failureOf(error: unknown): CallFailure {
  return error instanceof Error || error instanceof DOMException
    ? { name: error.name, message: error.message }
    : { name: "TypeError", message: String(error) };
}

export function localService(local: LocalService): {
  send: (value: unknown) => void;
  attach: (receive: Receive) => void;
} {
  const channel: { receive: Receive | null } = { receive: null };
  const context: Context = {
    local,
    fetches: fetchRecords(serviceRecords(FETCH_KEY)),
  };
  const reply = (data: Array<unknown>): void => {
    channel.receive?.({ data, ports: [] });
  };
  const events = new Map<number, (isOk: boolean) => void>();
  const counter = { next: PUSH_EVENT };
  const isFired = async (
    _scope: string,
    type: string,
    init: Record<string, unknown>,
  ): Promise<boolean> =>
    new Promise((resolve) => {
      counter.next += 1;
      const id = counter.next;
      events.set(id, resolve);
      reply(["event", id, type, init]);
    });
  const start = async (isStarted: boolean): Promise<void> => {
    try {
      if (local.kind === "wake") {
        await runDueSyncs(
          local.scope,
          isStarted ? isFired : async () => "unstarted",
          serviceRecords(SYNC_KEY),
        );
        serviceHost().finish(false);
        return;
      }
      if (local.kind === "fetch") {
        await dispatchFetch(context, local, isFired);
        serviceHost().finish(false);
        return;
      }
      const data =
        local.payload === ""
          ? null
          : await decryptPush(local.subscription, fromBase64(local.payload));
      reply(["event", PUSH_EVENT, "push", { data }]);
    } catch {
      serviceHost().finish(false);
    }
  };
  const send = (value: unknown): void => {
    if (!Array.isArray(value)) return;
    const [op, ...rest] = value as Array<unknown>;
    switch (op) {
      case "evaluated": {
        if (rest[0] === true || local.kind === "wake")
          void start(rest[0] === true);
        else serviceHost().finish(false);
        break;
      }
      case "done": {
        const [id, isOk, hasThrown] = rest;
        if (id === PUSH_EVENT && local.kind === "push")
          void finishPush(local, isOk === true && hasThrown !== true);
        events.get(Number(id))?.(isOk === true);
        events.delete(Number(id));
        break;
      }
      case "call": {
        const [id, method, ...args] = rest;
        void (async () => {
          try {
            const run = CALLS[String(method)];
            reply([
              "result",
              id,
              true,
              run == null ? null : ((await run(context, ...args)) ?? null),
            ]);
          } catch (error) {
            reply(["result", id, false, failureOf(error)]);
          }
        })();
        break;
      }
      default:
    }
  };
  return {
    send,
    attach: (receive) => {
      channel.receive = receive;
    },
  };
}
