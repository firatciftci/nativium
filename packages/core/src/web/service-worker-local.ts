import type {
  NotificationRecord,
  StoredNotification,
} from "./notification-objects.ts";
import type { ShownNotification } from "./notifications.native.ts";
import type {
  PushBudget,
  StoredSubscription,
  VisibilityHost,
} from "./push-objects.ts";
import type { CallFailure } from "./service-worker-scope.ts";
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
    }
  | { kind: "wake"; origin: string; scope: string };

type ServiceHost = {
  show: (request: string, done: (error: string | null) => void) => void;
  shown: (done: (list: string) => void) => void;
  close: (keys: string) => void;
  load: (key: string) => string | null;
  save: (key: string, value: string | null) => void;
  finish: () => void;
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

const CALLS: Record<
  string,
  (local: LocalService, ...args: Array<unknown>) => unknown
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
    await show(
      JSON.stringify(
        notificationRequest(
          storedNotification(String(scope), record as NotificationRecord),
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
  pushSubscription: (local) =>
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
  backgroundFetchGet: () => null,
  backgroundFetchIds: () => [],
  backgroundFetchAbort: () => false,
};

async function finishPush(
  local: Extract<LocalService, { kind: "push" }>,
): Promise<void> {
  try {
    await enforceUserVisible(
      visibility,
      local.subscription.scope,
      local.origin,
    );
  } catch {}
  serviceHost().finish();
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
  const start = async (): Promise<void> => {
    try {
      if (local.kind === "wake") {
        await runDueSyncs(local.scope, isFired, {
          load: () => serviceHost().load(SYNC_KEY),
          save: (stored) => {
            serviceHost().save(SYNC_KEY, stored);
          },
        });
        serviceHost().finish();
        return;
      }
      const data =
        local.payload === ""
          ? null
          : await decryptPush(local.subscription, fromBase64(local.payload));
      reply(["event", PUSH_EVENT, "push", { data }]);
    } catch {
      serviceHost().finish();
    }
  };
  const send = (value: unknown): void => {
    if (!Array.isArray(value)) return;
    const [op, ...rest] = value as Array<unknown>;
    switch (op) {
      case "evaluated": {
        if (rest[0] === true) void start();
        else serviceHost().finish();
        break;
      }
      case "done": {
        const [id, isOk] = rest;
        if (id === PUSH_EVENT && local.kind === "push") void finishPush(local);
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
              run == null ? null : await run(local, ...args),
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
