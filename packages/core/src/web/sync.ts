import type { RecordStore } from "./engine-records.ts";
import {
  CLAIM_RETRY_DELAY,
  didRunClaimed,
  EngineRecords,
  isClaimed,
  pageRecords,
  RECORDS_RETRY_DELAY,
} from "./engine-records.ts";
import { DOMException } from "./events.ts";
import { logError } from "./messaging.ts";

type Outcome = boolean | null | "unstarted";

export type Fire = (
  scope: string,
  type: "sync" | "periodicsync",
  init: Record<string, unknown>,
) => Promise<Outcome>;

type OneShot = {
  scope: string;
  tag: string;
  attempts: number;
  next: number;
  isAgain?: boolean;
};

type Periodic = {
  scope: string;
  tag: string;
  minInterval: number;
  next: number;
};

type Syncs = { oneShot: Array<OneShot>; periodic: Array<Periodic> };

type Kind = keyof Syncs;

type Named = { scope: string; tag: string };

export const SYNC_KEY = "nativium:sync";
const KINDS = ["oneShot", "periodic"] as const;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY = 5 * 60 * 1000;
const RETRY_FACTOR = 3;
const EVENT_TIMEOUT = 3 * 60 * 1000;
const MIN_PERIODIC_INTERVAL = 12 * 60 * 60 * 1000;

const records = new EngineRecords<Syncs>(
  pageRecords(SYNC_KEY),
  (text) =>
    text == null ? { oneShot: [], periodic: [] } : (JSON.parse(text) as Syncs),
  ({ oneShot, periodic }) =>
    oneShot.length === 0 && periodic.length === 0
      ? null
      : JSON.stringify({ oneShot, periodic }),
);

const state: {
  fire: Fire | null;
  waits: Map<string, number>;
  timer: ReturnType<typeof setTimeout> | null;
} = { fire: null, waits: new Map(), timer: null };

function claimOf(kind: Kind, { scope, tag }: Named): string {
  return JSON.stringify([SYNC_KEY, kind, scope, tag]);
}

function find<T extends Named>(
  list: Array<T>,
  { scope, tag }: Named,
): T | undefined {
  return list.find((entry) => entry.scope === scope && entry.tag === tag);
}

function read(message: string): Syncs {
  return records.read(() => new DOMException(message, "UnknownError"));
}

function change(message: string, edit: (syncs: Syncs) => void): void {
  records.changeOrThrow(edit, () => new DOMException(message, "UnknownError"));
}

function isOnline(): boolean {
  return (globalThis.navigator as Navigator | undefined)?.onLine !== false;
}

function nextPeriod(minInterval: number): number {
  return Date.now() + Math.max(minInterval, MIN_PERIODIC_INTERVAL);
}

async function inTime(run: Promise<Outcome>): Promise<Outcome> {
  const timer: { id?: ReturnType<typeof setTimeout> } = {};
  const timeout = new Promise<false>((resolve) => {
    timer.id = setTimeout(() => {
      resolve(false);
    }, EVENT_TIMEOUT);
  });
  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer.id);
  }
}

function remove<T>(list: Array<T>, item: T): void {
  const index = list.indexOf(item);
  if (index !== -1) list.splice(index, 1);
}

async function runOneShot(fire: Fire, started: OneShot): Promise<void> {
  const { scope, tag, attempts } = started;
  const isLastChance = attempts + 1 >= MAX_ATTEMPTS;
  let result: Outcome | "unsent";
  try {
    result = await inTime(
      fire(scope, "sync", { tag, lastChance: isLastChance }),
    );
  } catch {
    result = "unsent";
  }
  const isLost = await records.settle(({ oneShot }) => {
    const entry = find(oneShot, started);
    if (entry == null) return false;
    const isAgain = entry.isAgain === true;
    delete entry.isAgain;
    if (result === "unsent") {
      if (isAgain) entry.attempts = 0;
      entry.next = Date.now() + RECORDS_RETRY_DELAY;
    } else if (isAgain) {
      entry.attempts = 0;
      entry.next = 0;
    } else if (result === true || result == null || isLastChance) {
      remove(oneShot, entry);
      return result === "unstarted";
    } else {
      entry.attempts = attempts + 1;
      entry.next = Date.now() + RETRY_DELAY * RETRY_FACTOR ** attempts;
    }
    return false;
  });
  if (isLost)
    logError(
      `[nativium] The sync '${tag}' ended after ${MAX_ATTEMPTS} attempts, because the service worker of '${scope}' couldn't load. Register it again to try again.`,
    );
}

async function runPeriodic(fire: Fire, started: Periodic): Promise<void> {
  let result: Outcome | "unsent";
  try {
    result = await inTime(
      fire(started.scope, "periodicsync", { tag: started.tag }),
    );
  } catch {
    result = "unsent";
  }
  if (result != null && result !== "unsent") return;
  await records.settle(({ periodic }) => {
    const entry = find(periodic, started);
    if (entry == null) return;
    if (result == null) remove(periodic, entry);
    else entry.next = Date.now() + RECORDS_RETRY_DELAY;
  });
}

async function didRun(kind: Kind, name: Named): Promise<boolean> {
  const { fire } = state;
  if (fire == null) return false;
  return didRunClaimed(claimOf(kind, name), async () => {
    const now = Date.now();
    const started = records.change((syncs) => {
      const entry = find<OneShot | Periodic>(syncs[kind], name);
      if (entry == null || entry.next > now) return null;
      if ("isAgain" in entry) {
        entry.attempts = 0;
        delete entry.isAgain;
      } else if ("minInterval" in entry)
        entry.next = nextPeriod(entry.minInterval);
      return entry;
    });
    if (started == null) return false;
    const { result: entry } = started;
    if (entry != null)
      await ("attempts" in entry
        ? runOneShot(fire, entry)
        : runPeriodic(fire, entry));
    return true;
  });
}

async function start(kind: Kind, name: Named): Promise<void> {
  const claim = claimOf(kind, name);
  state.waits.set(claim, Infinity);
  if (await didRun(kind, name)) state.waits.delete(claim);
  else state.waits.set(claim, Date.now() + CLAIM_RETRY_DELAY);
  schedule();
}

function schedule(): void {
  if (state.timer != null) clearTimeout(state.timer);
  state.timer = null;
  if (state.fire == null || !isOnline()) return;
  const syncs = records.tryRead();
  if (syncs == null) {
    state.timer = setTimeout(schedule, RECORDS_RETRY_DELAY);
    return;
  }
  const now = Date.now();
  let soonest = Infinity;
  for (const kind of KINDS) {
    const list = syncs[kind];
    for (const entry of list) {
      const wait = state.waits.get(claimOf(kind, entry)) ?? 0;
      const next = Math.max(entry.next, wait);
      if (next <= now) void start(kind, entry);
      else soonest = Math.min(soonest, next);
    }
  }
  if (soonest !== Infinity)
    state.timer = setTimeout(schedule, Math.min(soonest - now, 2 ** 31 - 1));
}

export async function registerSync(scope: string, tag: string): Promise<void> {
  const name = { scope, tag };
  change("Background Sync is disabled.", ({ oneShot }) => {
    const isFiring = isClaimed(claimOf("oneShot", name));
    let entry = find(oneShot, name);
    if (entry == null) {
      entry = { scope, tag, attempts: 0, next: 0 };
      oneShot.push(entry);
    }
    if (isFiring) entry.isAgain = true;
  });
  schedule();
}

export async function syncTags(scope: string): Promise<Array<string>> {
  return read("Background Sync is disabled.")
    .oneShot.filter((entry) => entry.scope === scope)
    .map((entry) => entry.tag);
}

export async function registerPeriodicSync(
  scope: string,
  tag: string,
  minInterval: number,
): Promise<void> {
  change("Unknown error.", ({ periodic }) => {
    const found = find(periodic, { scope, tag });
    const next = nextPeriod(minInterval);
    if (found == null) periodic.push({ scope, tag, minInterval, next });
    else if (found.minInterval !== minInterval)
      Object.assign(found, { minInterval, next });
  });
  schedule();
}

export async function periodicSyncTags(scope: string): Promise<Array<string>> {
  return read("Unknown error.")
    .periodic.filter((entry) => entry.scope === scope)
    .map((entry) => entry.tag);
}

export async function unregisterPeriodicSync(
  scope: string,
  tag: string,
): Promise<void> {
  change("Unknown error.", ({ periodic }) => {
    const found = find(periodic, { scope, tag });
    if (found != null) remove(periodic, found);
  });
}

export function forgetSync(scope: string): void {
  records.change((syncs) => {
    syncs.oneShot = syncs.oneShot.filter((entry) => entry.scope !== scope);
    syncs.periodic = syncs.periodic.filter((entry) => entry.scope !== scope);
  });
}

export function listenToSync(fire: Fire): void {
  records.reset();
  state.waits.clear();
  state.fire = fire;
  addEventListener("online", schedule);
  schedule();
}

export async function runDueSyncs(
  scope: string,
  fire: Fire,
  store: RecordStore,
): Promise<void> {
  records.reset(store);
  state.fire = fire;
  const syncs = records.current();
  if (syncs == null) return;
  const now = Date.now();
  await Promise.all(
    KINDS.flatMap((kind) =>
      syncs[kind]
        .filter((entry) => entry.scope === scope && entry.next <= now)
        .map(async (entry) => didRun(kind, entry)),
    ),
  );
}
