import type { Worker } from "./messaging.ts";
import { AbortSignal, DOMException, onAbort } from "./events.ts";
import { idl, slotted } from "./idl.ts";
import { serveLocks, workerLocks } from "./messaging.ts";
import { activated } from "./prerender.ts";

type Mode = "exclusive" | "shared";
type Message = Array<unknown>;
type LockInfo = { clientId: string; mode: Mode; name: string };
type Entry = LockInfo & { id: number };
type Waiting = {
  granted?: () => void;
  unavailable?: () => void;
  stolen?: () => void;
  snapshot?: (held: Array<LockInfo>, pending: Array<LockInfo>) => void;
};
type Callback = (lock: Lock | null) => unknown;

const TOKEN = Symbol("Lock");
const PREFIX = "Failed to execute 'request' on 'LockManager': ";
const held = new Map<string, Array<Entry>>();
const queues = new Map<string, Array<Entry>>();
const routes = new Map<string, Worker>();
const waiting = new Map<number, Waiting>();
const locks = slotted<{ name: string; mode: Mode }>();
const managers = slotted<object>();
const client: { id: string | null; next: number } = { id: null, next: 1 };
const link: { up: ((message: Message) => void) | null } = { up: null };

function clientId(): string {
  client.id ??= crypto.randomUUID();
  return client.id;
}

function info(entry: Entry): LockInfo {
  return { clientId: entry.clientId, mode: entry.mode, name: entry.name };
}

function isGrantable(name: string, mode: Mode): boolean {
  const holders = held.get(name) ?? [];
  return mode === "exclusive"
    ? holders.length === 0
    : holders.every((entry) => entry.mode === "shared");
}

function processQueue(name: string): void {
  const queue = queues.get(name) ?? [];
  while (queue.length > 0) {
    const [first] = queue;
    if (first == null || !isGrantable(name, first.mode)) break;
    queue.shift();
    held.set(name, [...(held.get(name) ?? []), first]);
    deliver(["granted", first.clientId, first.id]);
  }
  if (queue.length === 0) queues.delete(name);
}

function removeWhere(
  table: Map<string, Array<Entry>>,
  isRemoved: (entry: Entry) => boolean,
  touched: Set<string>,
): void {
  for (const [name, entries] of table) {
    const kept = entries.filter((entry) => !isRemoved(entry));
    if (kept.length === entries.length) continue;
    touched.add(name);
    if (kept.length === 0) table.delete(name);
    else table.set(name, kept);
  }
}

function isQueued(
  entry: Entry,
  options: { isIfAvailable: boolean; isSteal: boolean },
): boolean {
  const { name } = entry;
  const queue = queues.get(name) ?? [];
  if (options.isSteal) {
    const victims = held.get(name) ?? [];
    for (const victim of victims)
      deliver(["stolen", victim.clientId, victim.id]);
    held.delete(name);
    queue.unshift(entry);
  } else if (
    options.isIfAvailable &&
    (queue.length > 0 || !isGrantable(name, entry.mode))
  )
    return false;
  else queue.push(entry);
  queues.set(name, queue);
  return true;
}

function snapshot(table: Map<string, Array<Entry>>): Array<LockInfo> {
  return [...table.values()].flat().map((entry) => info(entry));
}

function handle(message: Message): void {
  const [type, owner, id, name, mode, isIfAvailable, isSteal] = message as [
    string,
    string,
    number,
    string,
    Mode,
    boolean,
    boolean,
  ];
  if (type === "query") {
    deliver(["snapshot", owner, id, snapshot(held), snapshot(queues)]);
    return;
  }
  const touched = new Set<string>();
  const isOwned = (entry: Entry): boolean =>
    entry.clientId === owner && (type === "drop" || entry.id === id);
  switch (type) {
    case "request": {
      const entry = { clientId: owner, id, name, mode };
      if (isQueued(entry, { isIfAvailable, isSteal })) touched.add(name);
      else deliver(["unavailable", owner, id]);

      break;
    }
    case "release": {
      removeWhere(held, isOwned, touched);
      break;
    }
    case "abort": {
      removeWhere(queues, isOwned, touched);
      break;
    }
    case "drop": {
      removeWhere(held, isOwned, touched);
      removeWhere(queues, isOwned, touched);

      break;
    }
    // No default
  }
  for (const touchedName of touched) processQueue(touchedName);
}

function send(message: Message): void {
  if (link.up == null) queueMicrotask(() => handle(message));
  else link.up(message);
}

export function deliverLocks(message: Message): void {
  deliver(message);
}

function deliver(message: Message): void {
  const [type, target, id, ...rest] = message as [
    string,
    string,
    number,
    ...Array<unknown>,
  ];
  if (target !== clientId()) {
    const worker = routes.get(target);
    if (worker != null) workerLocks(worker, message);
    return;
  }
  const entry = waiting.get(id);
  switch (type) {
    case "snapshot": {
      waiting.delete(id);
      const [heldInfo, pendingInfo] = rest as [
        Array<LockInfo>,
        Array<LockInfo>,
      ];
      entry?.snapshot?.(heldInfo, pendingInfo);

      break;
    }
    case "granted": {
      entry?.granted?.();
      break;
    }
    case "unavailable": {
      entry?.unavailable?.();
      break;
    }
    case "stolen": {
      entry?.stolen?.();
      break;
    }
    // No default
  }
}

export function connectLocks(up: (message: Message) => void): void {
  link.up = up;
}

serveLocks({
  receive: (worker, message) => {
    routes.set(String(message[1]), worker);
    send(message);
  },
  drop: (worker) => {
    for (const [routed, route] of routes) {
      if (route !== worker) continue;
      routes.delete(routed);
      send(["drop", routed]);
    }
  },
});

export class Lock {
  constructor(token?: symbol, name = "", mode: Mode = "exclusive") {
    if (token !== TOKEN)
      throw new TypeError("Failed to construct 'Lock': Illegal constructor");
    locks.slots.set(this, { name, mode });
  }

  get name(): string {
    return locks.slot(this).name;
  }

  get mode(): Mode {
    return locks.slot(this).mode;
  }
}
idl(Lock);

function readOptions(options: unknown): {
  ifAvailable: boolean;
  mode: Mode;
  signal: AbortSignal | null;
  steal: boolean;
} {
  if (options != null && typeof options !== "object")
    throw new TypeError(
      `${PREFIX}The provided value is not of type 'LockOptions'.`,
    );
  const read = (key: string): unknown =>
    options == null ? undefined : Reflect.get(options, key);
  const isIfAvailable = Boolean(read("ifAvailable"));
  const rawMode = read("mode");
  const mode = rawMode === undefined ? "exclusive" : String(rawMode);
  if (mode !== "exclusive" && mode !== "shared")
    throw new TypeError(
      `${PREFIX}Failed to read the 'mode' property from 'LockOptions': The provided value '${mode}' is not a valid enum value of type LockMode.`,
    );
  const rawSignal = read("signal");
  if (rawSignal !== undefined && !(rawSignal instanceof AbortSignal))
    throw new TypeError(
      `${PREFIX}Failed to read the 'signal' property from 'LockOptions': Failed to convert value to 'AbortSignal'.`,
    );
  return {
    ifAvailable: isIfAvailable,
    mode,
    signal: rawSignal ?? null,
    steal: Boolean(read("steal")),
  };
}

async function run(callback: Callback, lock: Lock | null): Promise<unknown> {
  return callback(lock);
}

function isReleased(id: number): boolean {
  if (!waiting.delete(id)) return false;
  send(["release", clientId(), id]);
  return true;
}

async function hold(
  id: number,
  callback: Callback,
  lock: Lock,
  settle: {
    resolve: (value: unknown) => void;
    reject: (reason: unknown) => void;
  },
): Promise<void> {
  try {
    const value = await run(callback, lock);
    if (isReleased(id)) settle.resolve(value);
  } catch (error) {
    if (isReleased(id)) settle.reject(error);
  }
}

function validate(
  name: string,
  options: {
    ifAvailable: boolean;
    mode: Mode;
    signal: unknown;
    steal: boolean;
  },
  callback: unknown,
  count: number,
): asserts callback is Callback {
  if (typeof callback !== "function")
    throw new TypeError(
      `${PREFIX}parameter ${count === 2 ? 2 : 3} is not of type 'Function'.`,
    );
  const conflicts: Array<[boolean, string]> = [
    [name.startsWith("-"), "Names cannot start with '-'."],
    [
      options.steal && options.ifAvailable,
      "The 'steal' and 'ifAvailable' options cannot be used together.",
    ],
    [
      options.steal && options.mode !== "exclusive",
      "The 'steal' option may only be used with 'exclusive' locks.",
    ],
    [
      options.signal != null && options.steal,
      "The 'signal' and 'steal' options cannot be used together.",
    ],
    [
      options.signal != null && options.ifAvailable,
      "The 'signal' and 'ifAvailable' options cannot be used together.",
    ],
  ];
  for (const [isConflict, message] of conflicts)
    if (isConflict)
      throw new DOMException(`${PREFIX}${message}`, "NotSupportedError");
}

export class LockManager {
  constructor(token?: symbol) {
    if (token !== TOKEN)
      throw new TypeError(
        "Failed to construct 'LockManager': Illegal constructor",
      );
    managers.slots.set(this, {});
  }

  async request(
    name: unknown,
    second: unknown,
    ...rest: Array<unknown>
  ): Promise<unknown> {
    managers.slot(this);
    const count = arguments.length;
    await activated();
    if (count < 2)
      throw new TypeError(
        `${PREFIX}2 arguments required, but only ${count} present.`,
      );
    const [callback, rawOptions] =
      count === 2 ? [second, undefined] : [rest[0], second];
    const lockName = String(name);
    const options = readOptions(rawOptions);
    validate(lockName, options, callback, count);
    const { signal } = options;
    if (signal?.aborted === true) throw signal.reason;
    return new Promise((resolve, reject) => {
      const id = client.next;
      client.next += 1;
      const watch: { stop: () => void } = { stop: () => {} };
      waiting.set(id, {
        granted: () => {
          watch.stop();
          void hold(id, callback, new Lock(TOKEN, lockName, options.mode), {
            resolve,
            reject,
          });
        },
        unavailable: () => {
          waiting.delete(id);
          resolve(run(callback, null));
        },
        stolen: () => {
          waiting.delete(id);
          reject(
            new DOMException(
              "Lock broken by another request with the 'steal' option.",
              "AbortError",
            ),
          );
        },
      });
      if (signal != null)
        watch.stop = onAbort(signal, () => {
          if (!waiting.delete(id)) return;
          send(["abort", clientId(), id]);
          reject(signal.reason);
        });
      send([
        "request",
        clientId(),
        id,
        lockName,
        options.mode,
        options.ifAvailable,
        options.steal,
      ]);
    });
  }

  async query(): Promise<{ held: Array<LockInfo>; pending: Array<LockInfo> }> {
    managers.slot(this);
    return new Promise((resolve) => {
      const id = client.next;
      client.next += 1;
      waiting.set(id, {
        snapshot: (heldInfo, pendingInfo) => {
          resolve({ held: heldInfo, pending: pendingInfo });
        },
      });
      send(["query", clientId(), id]);
    });
  }
}
idl(LockManager);

export const lockManager = new LockManager(TOKEN);
