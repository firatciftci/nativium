import type { Host } from "#host";
import { nativeHost } from "#connection";
import {
  dispatch,
  Event,
  EventTarget,
  family,
  missingArguments,
  trust,
  withEventHandlers,
} from "./events.ts";
import { idl, slotted } from "./idl.ts";
import { trimmed } from "./trim.ts";

const EDGES = "\t ";
type SameSite = "strict" | "lax" | "none";
type Item = {
  domain: string | null;
  expires: number | null;
  name: string;
  partitioned: boolean;
  path: string;
  sameSite: SameSite;
  secure: boolean;
  value: string;
};
type Deleted = {
  domain: string | null;
  name: string;
  partitioned: boolean;
  path: string;
  sameSite?: SameSite;
  secure: boolean;
};
type Listed = Partial<Item>;
type Known = { item: Item; sameSite: SameSite | null };
export type Snapshot = Map<string, Known>;
export type CookieAccess = {
  list: (url: string) => string | Promise<string>;
  write: (url: string, line: string) => void | Promise<void>;
  isWorker: boolean;
};
type Slot = { url: () => string; known: Snapshot | null; access: CookieAccess };
export type CookieChange = { changed: Array<Item>; deleted: Array<Deleted> };

const INTERNAL = Symbol("cookie store");
const SAME_SITE = new Set<string>(["strict", "lax", "none"]);
const MALFORMED =
  "Cookie was malformed and could not be stored, due to problem(s) while parsing.";
const MAX_SIZE = 4096;
const EXPIRED = "Thu, 01 Jan 1970 00:00:00 GMT";
const stores = slotted<Slot>();
const watched = new WeakMap<Host, CookieStore>();
export const cookieHooks: { notify: (() => void) | null } = { notify: null };
const WINDOW: CookieAccess = {
  list: (url) => nativeHost()?.cookieList?.(url) ?? "[]",
  write: (url, line) => {
    nativeHost()?.setCookie?.(url, line);
  },
  isWorker: false,
};

function failure(method: string): string {
  return `Failed to execute '${method}' on 'CookieStore': `;
}

function usv(value: unknown): string {
  return String(value).toWellFormed();
}

function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" && value != null) || typeof value === "function"
  );
}

function dictionary(
  value: unknown,
  type: string,
  where: string,
): Record<string, unknown> {
  if (value == null) return {};
  if (!isObject(value))
    throw new TypeError(`${where}The provided value is not of type '${type}'.`);
  return value as Record<string, unknown>;
}

function member(
  options: Record<string, unknown>,
  key: string,
  type: string,
  where: string,
): unknown {
  const value = options[key];
  if (value === undefined)
    throw new TypeError(
      `${where}Failed to read the '${key}' property from '${type}': Required member is undefined.`,
    );
  return value;
}

function timestamp(value: unknown, type: string, where: string): number {
  const number = Number(value);
  if (!Number.isFinite(number))
    throw new TypeError(
      `${where}Failed to read the 'expires' property from '${type}': The provided double value is non-finite.`,
    );
  return number;
}

function sameSiteOf(value: unknown, type: string, where: string): SameSite {
  const text = usv(value);
  if (!SAME_SITE.has(text))
    throw new TypeError(
      `${where}Failed to read the 'sameSite' property from '${type}': The provided value '${text}' is not a valid enum value of type CookieSameSite.`,
    );
  return text as SameSite;
}

function documentURL(slot: Slot): URL {
  return new URL(slot.url());
}

function defaultPath(url: URL): string {
  const end = url.pathname.lastIndexOf("/");
  return end <= 0 ? "/" : url.pathname.slice(0, end);
}

function checkedDomain(
  domain: string | null,
  url: URL,
  where: string,
): string | null {
  if (domain == null) return null;
  if (domain === url.hostname && /^\[|^[\d.]+$|^[^.]+$/u.test(domain))
    return null;
  if (domain.startsWith("."))
    throw new TypeError(`${where}Cookie domain cannot start with "."`);
  if (
    url.hostname !== domain &&
    (!domain.includes(".") || !url.hostname.endsWith(`.${domain}`))
  )
    throw new TypeError(`${where}Cookie domain must domain-match current host`);
  return domain;
}

function checkedPath(path: string, url: URL, where: string): string {
  if (path === "") return defaultPath(url);
  if (!path.startsWith("/"))
    throw new TypeError(`${where}Cookie path must start with "/"`);
  return path.endsWith("/") ? path : `${path}/`;
}

function checkPair(name: string, value: string, where: string): void {
  const pair = name + value;
  for (const char of pair) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x3b || code === 0x7f || code < 0x20)
      throw new TypeError(`${where}${MALFORMED}`);
  }
  if (name.includes("="))
    throw new TypeError(`${where}Cookie name cannot contain '='`);
  if (name === "") {
    if (value.includes("="))
      throw new TypeError(
        `${where}Cookie value cannot contain '=' if the name is empty`,
      );
    if (value === "")
      throw new TypeError(`${where}Cookie name and value both cannot be empty`);
    if (/^__(?:host|secure)-/iu.test(value))
      throw new TypeError(`${where}${MALFORMED}`);
  }
  if (new TextEncoder().encode(pair).length > MAX_SIZE)
    throw new TypeError(`${where}${MALFORMED}`);
}

function checkHostPrefix(
  name: string,
  domain: string | null,
  path: string,
  where: string,
): void {
  if (!/^__host-/iu.test(name)) return;
  if (domain != null)
    throw new TypeError(
      `${where}Cookies with "__Host-" prefix cannot have a domain`,
    );
  if (path !== "/")
    throw new TypeError(
      `${where}Cookies with "__Host-" prefix cannot have a non-"/" path`,
    );
}

export function cookieKey(
  item: Pick<Item, "name" | "domain" | "path">,
): string {
  return `${item.name}\0${item.domain ?? ""}\0${item.path}`;
}

function attributes(
  url: URL,
  domain: string | null,
  path: string,
  sameSite: SameSite,
): string {
  const parts = [`Path=${path}`];
  if (domain != null) parts.push(`Domain=${domain}`);
  if (url.protocol === "https:") parts.push("Secure");
  parts.push(
    `SameSite=${sameSite[0]?.toUpperCase() ?? ""}${sameSite.slice(1)}`,
  );
  return parts.join("; ");
}

function knownOf(listed: Listed): Known {
  return {
    item: {
      domain: listed.domain ?? null,
      expires: listed.expires ?? null,
      name: listed.name ?? "",
      partitioned: false,
      path: listed.path ?? "/",
      sameSite: listed.sameSite ?? "lax",
      secure: listed.secure ?? false,
      value: listed.value ?? "",
    },
    sameSite: listed.sameSite ?? null,
  };
}

function parsed(listed: string): Array<Known> {
  const all = (JSON.parse(listed) as Array<Listed>).map((entry) =>
    knownOf(entry),
  );
  return all.toSorted((a, b) => b.item.path.length - a.item.path.length);
}

export function snapshotAt(url: string): Snapshot {
  const next: Snapshot = new Map();
  const entries = parsed(String(WINDOW.list(url)));
  for (const entry of entries) next.set(cookieKey(entry.item), entry);
  return next;
}

function deletedOf({ item, sameSite }: Known): Deleted {
  return {
    domain: item.domain,
    name: item.name,
    partitioned: item.partitioned,
    path: item.path,
    ...(sameSite != null && { sameSite }),
    secure: item.secure,
  };
}

function isSame(a: Item, b: Item): boolean {
  return (
    a.value === b.value &&
    a.expires === b.expires &&
    a.sameSite === b.sameSite &&
    a.secure === b.secure
  );
}

export function changeBetween(
  known: Snapshot,
  next: Snapshot,
  touched: string | null,
): CookieChange {
  const changed: Array<Item> = [];
  const deleted: Array<Deleted> = [];
  for (const [name, { item }] of next) {
    const previous = known.get(name)?.item;
    if (previous == null || name === touched || !isSame(previous, item))
      changed.push(item);
  }
  for (const [name, entry] of known)
    if (!next.has(name)) deleted.push(deletedOf(entry));
  return { changed, deleted };
}

async function announce(
  store: CookieStore,
  touched: string | null,
): Promise<void> {
  const slot = stores.slot(store);
  const next = snapshotAt(slot.url());
  const { changed, deleted } = changeBetween(slot.known ?? next, next, touched);
  slot.known = next;
  cookieHooks.notify?.();
  return new Promise((resolve) => {
    setTimeout(() => {
      if (changed.length > 0 || deleted.length > 0) {
        const event = new CookieChangeEvent("change", { changed, deleted });
        trust(event);
        dispatch(store, event);
      }
      resolve();
    }, 0);
  });
}

async function filtered(slot: Slot, name: string | null): Promise<Array<Item>> {
  const items = parsed(await slot.access.list(slot.url())).map(
    (entry) => entry.item,
  );
  return name == null ? items : items.filter((item) => item.name === name);
}

function query(
  store: unknown,
  method: string,
  args: Array<unknown>,
): { slot: Slot; name: string | null } {
  const where = failure(method);
  if (!(store instanceof CookieStore))
    throw new TypeError(`${where}Illegal invocation`);
  const slot = stores.slot(store);
  const [first] = args;
  if (first != null && !isObject(first)) return { slot, name: usv(first) };
  const options = dictionary(first, "CookieStoreGetOptions", where);
  const name = options.name === undefined ? null : usv(options.name);
  const url = options.url === undefined ? null : usv(options.url);
  if (method === "get" && name == null && url == null)
    throw new TypeError(`${where}CookieStoreGetOptions must not be empty`);
  if (url != null && slot.access.isWorker)
    throw new TypeError(`${where}URL must be within Service Worker scope`);
  if (url != null) {
    const own = documentURL(slot);
    const target = URL.parse(url, own.href);
    own.hash = "";
    if (target != null) target.hash = "";
    if (target?.href !== own.href)
      throw new TypeError(`${where}URL must match the document URL`);
  }
  return { slot, name };
}

export class CookieStore extends EventTarget {
  declare onchange: ((event: Event) => void) | null;

  constructor(token?: symbol, url?: () => string, access?: CookieAccess) {
    super();
    if (token !== INTERNAL || url == null || access == null)
      throw new TypeError(
        "Failed to construct 'CookieStore': Illegal constructor",
      );
    stores.slots.set(this, { url, known: null, access });
  }

  async get(...args: Array<unknown>): Promise<Item | null> {
    const { slot, name } = query(this, "get", args);
    const [first] = await filtered(slot, name);
    return first ?? null;
  }

  async getAll(...args: Array<unknown>): Promise<Array<Item>> {
    const { slot, name } = query(this, "getAll", args);
    return filtered(slot, name);
  }

  async set(...args: Array<unknown>): Promise<void> {
    const where = failure("set");
    if (!(this instanceof CookieStore))
      throw new TypeError(`${where}Illegal invocation`);
    if (args.length === 0) throw missingArguments("CookieStore", 1, 0, "set");
    const slot = stores.slot(this);
    const url = documentURL(slot);
    const init =
      args.length > 1
        ? { name: args[0], value: args[1] }
        : dictionary(args[0], "CookieInit", where);
    const domainOption = init.domain == null ? null : usv(init.domain);
    const expires =
      init.expires == null
        ? null
        : timestamp(init.expires, "CookieInit", where);
    const name = trimmed(usv(member(init, "name", "CookieInit", where)), EDGES);
    const pathOption = init.path === undefined ? "/" : usv(init.path);
    const sameSite =
      init.sameSite === undefined
        ? "strict"
        : sameSiteOf(init.sameSite, "CookieInit", where);
    const value = trimmed(
      usv(member(init, "value", "CookieInit", where)),
      EDGES,
    );
    checkPair(name, value, where);
    const domain = checkedDomain(domainOption, url, where);
    const path = checkedPath(pathOption, url, where);
    checkHostPrefix(name, domain, path, where);
    const lifetime =
      expires == null ? "" : `; Expires=${new Date(expires).toUTCString()}`;
    await slot.access.write(
      slot.url(),
      `${name}=${value}${lifetime}; ${attributes(url, domain, path, sameSite)}`,
    );
    if (!slot.access.isWorker)
      await announce(this, cookieKey({ name, domain, path }));
  }

  async delete(...args: Array<unknown>): Promise<void> {
    const where = failure("delete");
    if (!(this instanceof CookieStore))
      throw new TypeError(`${where}Illegal invocation`);
    if (args.length === 0)
      throw missingArguments("CookieStore", 1, 0, "delete");
    const slot = stores.slot(this);
    const url = documentURL(slot);
    const [first] = args;
    const options =
      first != null && !isObject(first)
        ? { name: first }
        : dictionary(first, "CookieStoreDeleteOptions", where);
    const domainOption = options.domain == null ? null : usv(options.domain);
    const name = trimmed(
      usv(member(options, "name", "CookieStoreDeleteOptions", where)),
      EDGES,
    );
    const pathOption = options.path === undefined ? "/" : usv(options.path);
    const domain = checkedDomain(domainOption, url, where);
    const path = checkedPath(pathOption, url, where);
    await slot.access.write(
      slot.url(),
      `${name}=; Expires=${EXPIRED}; ${attributes(url, domain, path, "strict")}`,
    );
    if (!slot.access.isWorker) await announce(this, null);
  }
}

withEventHandlers(CookieStore, ["change"]);
idl(CookieStore);
Object.defineProperty(CookieStore, "length", { value: 0 });

for (const [name, length] of [
  ["get", 0],
  ["getAll", 0],
  ["set", 1],
  ["delete", 1],
] as const)
  Object.defineProperty(Reflect.get(CookieStore.prototype, name), "length", {
    value: length,
    configurable: true,
  });

const LIST_KEYS = [
  "domain",
  "expires",
  "name",
  "partitioned",
  "path",
  "sameSite",
  "secure",
  "value",
] as const;

function listItem(value: unknown, where: string): Listed {
  const source = dictionary(value, "CookieListItem", where);
  const item: Record<string, unknown> = {};
  for (const name of LIST_KEYS) {
    const raw = source[name];
    if (raw === undefined) continue;
    switch (name) {
      case "domain": {
        item[name] = raw == null ? null : usv(raw);
        break;
      }
      case "expires": {
        item[name] =
          raw == null ? null : timestamp(raw, "CookieListItem", where);
        break;
      }
      case "partitioned":
      case "secure": {
        item[name] = Boolean(raw);
        break;
      }
      case "sameSite": {
        item[name] = sameSiteOf(raw, "CookieListItem", where);
        break;
      }
      default: {
        item[name] = usv(raw);
      }
    }
  }
  return item;
}

export function cookieList(
  value: unknown,
  name: string,
  where: string,
  type = "CookieChangeEventInit",
): ReadonlyArray<Listed> {
  if (value === undefined) return Object.freeze([]);
  const reading = `${where}Failed to read the '${name}' property from '${type}': `;
  if (
    !isObject(value) ||
    typeof Reflect.get(value, Symbol.iterator) !== "function"
  )
    throw new TypeError(
      `${reading}The provided value cannot be converted to a sequence.`,
    );
  const items: Array<Listed> = Array.from(value as Iterable<unknown>, (entry) =>
    listItem(entry, reading),
  );
  return Object.freeze(items);
}

const changes = family<{
  changed: ReadonlyArray<Listed>;
  deleted: ReadonlyArray<Listed>;
}>("changed");

export class CookieChangeEvent extends Event {
  constructor(type: string, init?: unknown) {
    if (arguments.length === 0)
      throw missingArguments("CookieChangeEvent", 1, 0);
    const where = "Failed to construct 'CookieChangeEvent': ";
    const options = dictionary(init, "CookieChangeEventInit", where);
    super(type, options);
    changes.init(this, {
      changed: cookieList(options.changed, "changed", where),
      deleted: cookieList(options.deleted, "deleted", where),
    });
  }

  get changed(): ReadonlyArray<Listed> {
    return changes.of(this).changed;
  }

  get deleted(): ReadonlyArray<Listed> {
    return changes.of(this).deleted;
  }
}

idl(CookieChangeEvent);
Object.defineProperty(CookieChangeEvent, "length", { value: 1 });

export function cookiesChanged(): void {
  const host = nativeHost();
  const store = host == null ? null : watched.get(host);
  if (store == null) cookieHooks.notify?.();
  else void announce(store, null);
}

export function writeCookie(url: string, line: string): void {
  void WINDOW.write(url, line);
  cookiesChanged();
}

export function createCookieStore(
  url: () => string,
  access: CookieAccess,
): CookieStore {
  return new CookieStore(INTERNAL, url, access);
}

export function installCookieStore(url: () => string): {
  globals: Record<string, unknown>;
  cookieStore: () => CookieStore;
} {
  const made: { store: CookieStore | null } = { store: null };
  return {
    globals: { CookieStore, CookieChangeEvent },
    cookieStore: () => {
      if (made.store != null) return made.store;
      const store = new CookieStore(INTERNAL, url, WINDOW);
      made.store = store;
      stores.slot(store).known = snapshotAt(url());
      const host = nativeHost();
      if (host != null) watched.set(host, store);
      return store;
    },
  };
}
