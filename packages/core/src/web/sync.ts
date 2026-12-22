import type { RecordStore } from "./engine-records.ts";
import {
  EngineRecords,
  pageRecords,
  RECORDS_RETRY_DELAY,
} from "./engine-records.ts";
import { DOMException } from "./events.ts";

export type Fire = (
  scope: string,
  type: "sync" | "periodicsync",
  init: Record<string, unknown>,
) => Promise<boolean | null>;

type OneShot = { scope: string; tag: string; attempts: number; next: number };

type Periodic = {
  scope: string;
  tag: string;
  minInterval: number;
  next: number;
};

type Syncs = { oneShot: Array<OneShot>; periodic: Array<Periodic> };

export const SYNC_KEY = "nativium:sync";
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
  firing: Map<OneShot, boolean>;
  timer: ReturnType<typeof setTimeout> | null;
} = { fire: null, firing: new Map(), timer: null };

function oneShots(): Array<OneShot> {
  return records.read(
    () => new DOMException("Background Sync is disabled.", "UnknownError"),
  ).oneShot;
}

function periodics(): Array<Periodic> {
  return records.read(() => new DOMException("Unknown error.", "UnknownError"))
    .periodic;
}

function isOnline(): boolean {
  return (globalThis.navigator as Navigator | undefined)?.onLine !== false;
}

async function inTime(run: Promise<boolean | null>): Promise<boolean | null> {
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

function remove<T>(list: Array<T> | undefined, item: T): void {
  if (list == null) return;
  const index = list.indexOf(item);
  if (index !== -1) list.splice(index, 1);
}

async function runOneShot(entry: OneShot): Promise<void> {
  const fire = state.fire;
  if (fire == null) return;
  state.firing.set(entry, false);
  entry.attempts += 1;
  const isLastChance = entry.attempts >= MAX_ATTEMPTS;
  const outcome = fire(entry.scope, "sync", {
    tag: entry.tag,
    lastChance: isLastChance,
  });
  let result: boolean | null | "unsent";
  try {
    result = await inTime(outcome);
  } catch {
    result = "unsent";
  }
  const isDone = result !== false;
  const isReregistered = state.firing.get(entry) === true;
  state.firing.delete(entry);
  if (result === "unsent") {
    entry.attempts = isReregistered ? 0 : entry.attempts - 1;
    entry.next = Date.now() + RECORDS_RETRY_DELAY;
  } else if (isReregistered) {
    entry.attempts = 0;
    entry.next = 0;
  } else if (isDone || isLastChance) remove(records.tryRead()?.oneShot, entry);
  else
    entry.next =
      Date.now() + RETRY_DELAY * RETRY_FACTOR ** (entry.attempts - 1);
  records.save();
}

async function runPeriodic(entry: Periodic): Promise<void> {
  const fire = state.fire;
  if (fire == null) return;
  entry.next = Date.now() + Math.max(entry.minInterval, MIN_PERIODIC_INTERVAL);
  records.save();
  const outcome = fire(entry.scope, "periodicsync", { tag: entry.tag });
  try {
    if ((await inTime(outcome)) !== null) return;
  } catch {
    entry.next = Date.now() + RECORDS_RETRY_DELAY;
    records.save();
    return;
  }
  remove(records.tryRead()?.periodic, entry);
  records.save();
}

async function run(entry: OneShot | Periodic): Promise<void> {
  await ("attempts" in entry ? runOneShot(entry) : runPeriodic(entry));
  schedule();
}

function schedule(): void {
  if (state.timer != null) clearTimeout(state.timer);
  state.timer = null;
  if (state.fire == null || !isOnline()) return;
  const loaded = records.tryRead();
  if (loaded == null) {
    state.timer = setTimeout(schedule, RECORDS_RETRY_DELAY);
    return;
  }
  const now = Date.now();
  let soonest = Infinity;
  const { oneShot, periodic } = loaded;
  for (const entry of oneShot) {
    if (state.firing.has(entry)) continue;
    if (entry.next <= now) void run(entry);
    else soonest = Math.min(soonest, entry.next);
  }
  for (const entry of periodic) {
    if (entry.next <= now) void run(entry);
    else soonest = Math.min(soonest, entry.next);
  }
  if (soonest !== Infinity)
    state.timer = setTimeout(schedule, Math.min(soonest - now, 2 ** 31 - 1));
}

export async function registerSync(scope: string, tag: string): Promise<void> {
  const oneShot = oneShots();
  const found = oneShot.find(
    (entry) => entry.scope === scope && entry.tag === tag,
  );
  if (found == null) oneShot.push({ scope, tag, attempts: 0, next: 0 });
  else if (state.firing.has(found)) state.firing.set(found, true);
  records.save();
  schedule();
}

export async function syncTags(scope: string): Promise<Array<string>> {
  return oneShots()
    .filter((entry) => entry.scope === scope)
    .map((entry) => entry.tag);
}

export async function registerPeriodicSync(
  scope: string,
  tag: string,
  minInterval: number,
): Promise<void> {
  const periodic = periodics();
  const found = periodic.find(
    (entry) => entry.scope === scope && entry.tag === tag,
  );
  const next = Date.now() + Math.max(minInterval, MIN_PERIODIC_INTERVAL);
  if (found == null) periodic.push({ scope, tag, minInterval, next });
  else if (found.minInterval !== minInterval)
    Object.assign(found, { minInterval, next });
  records.save();
  schedule();
}

export async function periodicSyncTags(scope: string): Promise<Array<string>> {
  return periodics()
    .filter((entry) => entry.scope === scope)
    .map((entry) => entry.tag);
}

export async function unregisterPeriodicSync(
  scope: string,
  tag: string,
): Promise<void> {
  const periodic = periodics();
  const found = periodic.find(
    (entry) => entry.scope === scope && entry.tag === tag,
  );
  if (found == null) return;
  remove(periodic, found);
  records.save();
}

export function forgetSync(scope: string): void {
  const loaded = records.tryRead();
  if (loaded == null) return;
  loaded.oneShot = loaded.oneShot.filter((entry) => entry.scope !== scope);
  loaded.periodic = loaded.periodic.filter((entry) => entry.scope !== scope);
  records.save();
}

export function listenToSync(fire: Fire): void {
  records.reset();
  state.firing.clear();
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
  state.firing.clear();
  const now = Date.now();
  const loaded = records.tryRead();
  if (loaded == null) return;
  const due = [...loaded.oneShot, ...loaded.periodic].filter(
    (entry) => entry.scope === scope && entry.next <= now,
  );
  await Promise.all(
    due.map(async (entry) =>
      "attempts" in entry ? runOneShot(entry) : runPeriodic(entry),
    ),
  );
}
