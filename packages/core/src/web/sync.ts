import { nativeHost } from "#connection";

export type Fire = (
  scope: string,
  type: "sync" | "periodicsync",
  init: Record<string, unknown>,
) => Promise<boolean | null>;

export type SyncStore = {
  load: () => string | null;
  save: (value: string | null) => void;
};

type OneShot = { scope: string; tag: string; attempts: number; next: number };

type Periodic = {
  scope: string;
  tag: string;
  minInterval: number;
  next: number;
};

export const SYNC_KEY = "nativium:sync";
const MAX_ATTEMPTS = 3;
const RETRY_DELAY = 5 * 60 * 1000;
const RETRY_FACTOR = 3;
const EVENT_TIMEOUT = 3 * 60 * 1000;
const MIN_PERIODIC_INTERVAL = 12 * 60 * 60 * 1000;

const pageStore: SyncStore = {
  load: () => {
    const text = nativeHost()?.cache?.load();
    const all = JSON.parse(text == null || text === "" ? "{}" : text) as Record<
      string,
      string
    >;
    return all[SYNC_KEY] ?? null;
  },
  save: (value) => {
    nativeHost()?.cache?.set(SYNC_KEY, value);
  },
};

const state: {
  fire: Fire | null;
  store: SyncStore;
  loaded: { oneShot: Array<OneShot>; periodic: Array<Periodic> } | null;
  firing: Map<OneShot, boolean>;
  timer: ReturnType<typeof setTimeout> | null;
} = {
  fire: null,
  store: pageStore,
  loaded: null,
  firing: new Map(),
  timer: null,
};

function entries(): { oneShot: Array<OneShot>; periodic: Array<Periodic> } {
  if (state.loaded != null) return state.loaded;
  let loaded = { oneShot: [], periodic: [] };
  try {
    const stored = state.store.load();
    if (stored != null) loaded = JSON.parse(stored) as typeof loaded;
  } catch {}
  state.loaded = loaded;
  return loaded;
}

function persist(): void {
  const { oneShot, periodic } = entries();
  state.store.save(
    oneShot.length === 0 && periodic.length === 0
      ? null
      : JSON.stringify({ oneShot, periodic }),
  );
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

function remove<T>(list: Array<T>, item: T): void {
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
  const isDone = (await inTime(outcome)) !== false;
  const isReregistered = state.firing.get(entry) === true;
  state.firing.delete(entry);
  if (isReregistered) {
    entry.attempts = 0;
    entry.next = 0;
  } else if (isDone || isLastChance) remove(entries().oneShot, entry);
  else
    entry.next =
      Date.now() + RETRY_DELAY * RETRY_FACTOR ** (entry.attempts - 1);
  persist();
}

async function runPeriodic(entry: Periodic): Promise<void> {
  const fire = state.fire;
  if (fire == null) return;
  entry.next = Date.now() + Math.max(entry.minInterval, MIN_PERIODIC_INTERVAL);
  persist();
  const outcome = fire(entry.scope, "periodicsync", { tag: entry.tag });
  if ((await inTime(outcome)) !== null) return;
  remove(entries().periodic, entry);
  persist();
}

async function run(entry: OneShot | Periodic): Promise<void> {
  await ("attempts" in entry ? runOneShot(entry) : runPeriodic(entry));
  schedule();
}

function schedule(): void {
  if (state.timer != null) clearTimeout(state.timer);
  state.timer = null;
  if (state.fire == null || !isOnline()) return;
  const now = Date.now();
  let soonest = Infinity;
  const { oneShot, periodic } = entries();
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
  const { oneShot } = entries();
  const found = oneShot.find(
    (entry) => entry.scope === scope && entry.tag === tag,
  );
  if (found == null) oneShot.push({ scope, tag, attempts: 0, next: 0 });
  else if (state.firing.has(found)) state.firing.set(found, true);
  persist();
  schedule();
}

export async function syncTags(scope: string): Promise<Array<string>> {
  return entries()
    .oneShot.filter((entry) => entry.scope === scope)
    .map((entry) => entry.tag);
}

export async function registerPeriodicSync(
  scope: string,
  tag: string,
  minInterval: number,
): Promise<void> {
  const { periodic } = entries();
  const found = periodic.find(
    (entry) => entry.scope === scope && entry.tag === tag,
  );
  const next = Date.now() + Math.max(minInterval, MIN_PERIODIC_INTERVAL);
  if (found == null) periodic.push({ scope, tag, minInterval, next });
  else if (found.minInterval !== minInterval)
    Object.assign(found, { minInterval, next });
  persist();
  schedule();
}

export async function periodicSyncTags(scope: string): Promise<Array<string>> {
  return entries()
    .periodic.filter((entry) => entry.scope === scope)
    .map((entry) => entry.tag);
}

export async function unregisterPeriodicSync(
  scope: string,
  tag: string,
): Promise<void> {
  const { periodic } = entries();
  const found = periodic.find(
    (entry) => entry.scope === scope && entry.tag === tag,
  );
  if (found == null) return;
  remove(periodic, found);
  persist();
}

export function forgetSync(scope: string): void {
  const loaded = entries();
  loaded.oneShot = loaded.oneShot.filter((entry) => entry.scope !== scope);
  loaded.periodic = loaded.periodic.filter((entry) => entry.scope !== scope);
  persist();
}

export function listenToSync(fire: Fire): void {
  state.loaded = null;
  state.firing.clear();
  state.fire = fire;
  addEventListener("online", schedule);
  schedule();
}

export async function runDueSyncs(
  scope: string,
  fire: Fire,
  store: SyncStore,
): Promise<void> {
  Object.assign(state, { fire, store, loaded: null });
  state.firing.clear();
  const now = Date.now();
  const { oneShot, periodic } = entries();
  const due = [...oneShot, ...periodic].filter(
    (entry) => entry.scope === scope && entry.next <= now,
  );
  await Promise.all(
    due.map(async (entry) =>
      "attempts" in entry ? runOneShot(entry) : runPeriodic(entry),
    ),
  );
}
