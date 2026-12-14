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

export type LocalService = {
  origin: string;
  subscription: StoredSubscription;
  payload: string;
};

type ServiceHost = {
  show: (request: string, done: (error: string | null) => void) => void;
  shown: (done: (list: string) => void) => void;
  close: (keys: string) => void;
  budget: () => string | null;
  saveBudget: (budget: string) => void;
  finish: () => void;
};

type Receive = (opened: { data: unknown; ports: Array<never> }) => void;

const PUSH_EVENT = 1;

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
    const text = serviceHost().budget();
    return text == null ? null : (JSON.parse(text) as PushBudget);
  },
  saveBudget: (budget) => {
    serviceHost().saveBudget(JSON.stringify(budget));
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
  pushSubscription: ({ subscription }) => ({
    endpoint: subscription.endpoint,
    applicationServerKey: fromBase64(subscription.key),
    p256dh: fromBase64(subscription.p256dh),
    auth: fromBase64(subscription.auth),
  }),
  pushUnsubscribe: () => false,
  pushPermission: () => "granted",
  syncTags: () => [],
  periodicSyncTags: () => [],
  backgroundFetchGet: () => null,
  backgroundFetchIds: () => [],
  backgroundFetchAbort: () => false,
};

async function finishPush(local: LocalService): Promise<void> {
  try {
    await enforceUserVisible(
      visibility,
      local.subscription.scope,
      local.origin,
    );
  } catch {
  } finally {
    serviceHost().finish();
  }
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
  const push = async (): Promise<void> => {
    try {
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
    if (op === "evaluated") {
      if (rest[0] === true) void push();
      else serviceHost().finish();
    } else if (op === "done" && rest[0] === PUSH_EVENT) {
      void finishPush(local);
    } else if (op === "call") {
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
    }
  };
  return {
    send,
    attach: (receive) => {
      channel.receive = receive;
    },
  };
}
