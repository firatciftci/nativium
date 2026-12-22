import type { CookieChange, Snapshot } from "./cookie-store.ts";
import {
  changeBetween,
  cookieHooks,
  cookieKey,
  snapshotAt,
} from "./cookie-store.ts";
import {
  EngineRecords,
  pageRecords,
  RECORDS_RETRY_DELAY,
} from "./engine-records.ts";
import { DOMException, missingArguments } from "./events.ts";
import { idl, slotted } from "./idl.ts";

export type CookieSubscription = { name?: string; url: string };
export type CookieBackend = {
  subscribe: (scope: string, list: Array<CookieSubscription>) => Promise<void>;
  subscriptions: (scope: string) => Promise<Array<CookieSubscription>>;
  unsubscribe: (
    scope: string,
    list: Array<CookieSubscription>,
  ) => Promise<void>;
};
type Fire = (scope: string, change: CookieChange) => Promise<unknown>;
type Subscribed = Record<string, Array<CookieSubscription>>;

const KEY = "nativium:cookie-subscriptions";
const INTERNAL = Symbol("cookie store manager");
const records = new EngineRecords<Subscribed>(
  pageRecords(KEY),
  (text) => JSON.parse(text ?? "{}") as Subscribed,
  (all) => (Object.keys(all).length === 0 ? null : JSON.stringify(all)),
);
const state: { fire: Fire | null; watched: Map<string, Snapshot> } = {
  fire: null,
  watched: new Map(),
};
const managers = slotted<{ scope: string; backend: CookieBackend }>();

function subscribed(): Subscribed {
  return records.read(
    () =>
      new DOMException(
        "An unknown error occurred while subscribing to cookie changes.",
        "UnknownError",
      ),
  );
}

function watch(url: string): void {
  if (state.fire != null && !state.watched.has(url))
    state.watched.set(url, snapshotAt(url));
}

function isSame(a: CookieSubscription, b: CookieSubscription): boolean {
  return a.name === b.name && a.url === b.url;
}

export async function subscribeCookies(
  scope: string,
  list: Array<CookieSubscription>,
): Promise<void> {
  const all = subscribed();
  const current = all[scope] ?? [];
  for (const entry of list) {
    if (current.every((found) => !isSame(found, entry))) current.push(entry);
    watch(entry.url);
  }
  if (current.length > 0) all[scope] = current;
  records.save();
}

export async function cookieSubscriptions(
  scope: string,
): Promise<Array<CookieSubscription>> {
  return (subscribed()[scope] ?? []).map((entry) => ({ ...entry }));
}

export async function unsubscribeCookies(
  scope: string,
  list: Array<CookieSubscription>,
): Promise<void> {
  const all = subscribed();
  const current = (all[scope] ?? []).filter((found) =>
    list.every((entry) => !isSame(found, entry)),
  );
  if (current.length === 0) Reflect.deleteProperty(all, scope);
  else all[scope] = current;
  records.save();
}

export function forgetCookieSubscriptions(scope: string): void {
  const all = records.tryRead();
  if (all == null) return;
  Reflect.deleteProperty(all, scope);
  records.save();
}

function matching(
  list: Array<CookieSubscription>,
  changes: Map<string, CookieChange>,
): CookieChange {
  const changed = new Map<string, CookieChange["changed"][number]>();
  const deleted = new Map<string, CookieChange["deleted"][number]>();
  for (const entry of list) {
    const change = changes.get(entry.url);
    if (change == null) continue;
    for (const item of change.changed)
      if (entry.name == null || entry.name === item.name)
        changed.set(cookieKey(item), item);
    for (const item of change.deleted)
      if (entry.name == null || entry.name === item.name)
        deleted.set(cookieKey(item), item);
  }
  return { changed: [...changed.values()], deleted: [...deleted.values()] };
}

function notify(): void {
  const fire = state.fire;
  if (fire == null) return;
  const changes = new Map<string, CookieChange>();
  for (const [url, known] of state.watched) {
    const next = snapshotAt(url);
    changes.set(url, changeBetween(known, next, null));
    state.watched.set(url, next);
  }
  const all = records.peek() ?? {};
  for (const [scope, list] of Object.entries(all)) {
    for (const entry of list) watch(entry.url);
    const change = matching(list, changes);
    if (change.changed.length > 0 || change.deleted.length > 0)
      void fire(scope, change);
  }
}

function watchSubscribed(): void {
  const all = records.tryRead();
  if (all == null) {
    setTimeout(watchSubscribed, RECORDS_RETRY_DELAY);
    return;
  }
  for (const list of Object.values(all))
    for (const entry of list) watch(entry.url);
}

export function listenToCookies(fire: Fire): void {
  records.reset();
  state.fire = fire;
  state.watched.clear();
  watchSubscribed();
  cookieHooks.notify = notify;
}

function failure(method: string): string {
  return `Failed to execute '${method}' on 'CookieStoreManager': `;
}

function subscriptionsOf(
  value: unknown,
  scope: string,
  where: string,
): Array<CookieSubscription> {
  if (
    typeof value !== "function" &&
    (typeof value !== "object" || value == null)
  )
    throw new TypeError(
      `${where}The provided value cannot be converted to a sequence.`,
    );
  if (typeof Reflect.get(value, Symbol.iterator) !== "function")
    throw new TypeError(
      `${where}The object must have a callable @@iterator property.`,
    );
  const list: Array<CookieSubscription> = [];
  for (const entry of value as Iterable<unknown>) {
    if (
      entry != null &&
      typeof entry !== "object" &&
      typeof entry !== "function"
    )
      throw new TypeError(
        `${where}The provided value is not of type 'CookieStoreGetOptions'.`,
      );
    const options = (entry ?? {}) as Record<string, unknown>;
    const name = options.name;
    const url = options.url;
    const target = URL.parse(
      url === undefined ? scope : String(url).toWellFormed(),
      scope,
    );
    if (!target?.href.startsWith(scope))
      throw new TypeError(`${where}URL must be within ServiceWorker scope`);
    list.push(
      name === undefined
        ? { url: target.href }
        : { name: String(name).toWellFormed(), url: target.href },
    );
  }
  return list;
}

function managerSlot(
  manager: unknown,
  method: string,
): { scope: string; backend: CookieBackend } {
  if (!(manager instanceof CookieStoreManager))
    throw new TypeError(`${failure(method)}Illegal invocation`);
  return managers.slot(manager);
}

export class CookieStoreManager {
  constructor(token?: symbol, scope?: string, backend?: CookieBackend) {
    if (token !== INTERNAL || scope == null || backend == null)
      throw new TypeError(
        "Failed to construct 'CookieStoreManager': Illegal constructor",
      );
    managers.slots.set(this, { scope, backend });
  }

  async getSubscriptions(): Promise<Array<CookieSubscription>> {
    const { scope, backend } = managerSlot(this, "getSubscriptions");
    return backend.subscriptions(scope);
  }

  async subscribe(...args: Array<unknown>): Promise<void> {
    const { scope, backend } = managerSlot(this, "subscribe");
    if (args.length === 0)
      throw missingArguments("CookieStoreManager", 1, 0, "subscribe");
    await backend.subscribe(
      scope,
      subscriptionsOf(args[0], scope, failure("subscribe")),
    );
  }

  async unsubscribe(...args: Array<unknown>): Promise<void> {
    const { scope, backend } = managerSlot(this, "unsubscribe");
    if (args.length === 0)
      throw missingArguments("CookieStoreManager", 1, 0, "unsubscribe");
    await backend.unsubscribe(
      scope,
      subscriptionsOf(args[0], scope, failure("unsubscribe")),
    );
  }
}

idl(CookieStoreManager);
Object.defineProperty(CookieStoreManager, "length", { value: 0 });
for (const [name, length] of [
  ["subscribe", 1],
  ["unsubscribe", 1],
] as const)
  Object.defineProperty(
    Reflect.get(CookieStoreManager.prototype, name),
    "length",
    { value: length, configurable: true },
  );

export function createCookieStoreManager(
  scope: string,
  backend: CookieBackend,
): CookieStoreManager {
  return new CookieStoreManager(INTERNAL, scope, backend);
}
