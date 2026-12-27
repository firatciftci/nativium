import { useFamily } from "#native/linked";
import type {
  BackgroundFetchInfo,
  RequestWire,
  ResponseWire,
  UIOptions,
} from "./background-fetch-objects.ts";
import type { StoredFetch } from "./background-fetch-store.ts";
import type { BackgroundFetchState } from "./background-fetch.native.ts";
import { applyBackgroundFetch } from "./background-fetch-objects.ts";
import {
  applySnapshot,
  FETCH_KEY,
  fetchClaim,
  fetchRecords,
  infoOf,
  responseOf,
  resultEvent,
} from "./background-fetch-store.ts";
import Native from "./background-fetch.native.ts";
import {
  CLAIM_RETRY_DELAY,
  didRunClaimed,
  isClaimed,
  pageRecords,
  RECORDS_RETRY_DELAY,
} from "./engine-records.ts";
import { DOMException } from "./events.ts";

type Fire = (
  scope: string,
  type: string,
  init: Record<string, unknown>,
) => Promise<boolean | null>;

type Broadcast = (info: BackgroundFetchInfo) => void;

const records = fetchRecords(pageRecords(FETCH_KEY));
const state: {
  fire: Fire | null;
  broadcast: Broadcast | null;
  waiting: Map<string, Array<() => void>>;
  dispatched: Set<string>;
  run: number;
} = {
  fire: null,
  broadcast: null,
  waiting: new Map(),
  dispatched: new Set(),
  run: 0,
};

function entries(action: string): Array<StoredFetch> {
  const list = records.current();
  if (list == null)
    throw new DOMException(
      `Failed to ${action} due to I/O error.`,
      "AbortError",
    );
  return list;
}

function changeOne(
  key: string,
  didEdit: (stored: StoredFetch) => boolean,
): { result: StoredFetch | undefined } | null {
  return records.change((list) =>
    list.find((entry) => entry.key === key && didEdit(entry)),
  );
}

function retry(run: () => void, delay: number): void {
  const { run: started } = state;
  setTimeout(() => {
    if (state.run === started) run();
  }, delay);
}

function wake(key: string): void {
  const list = state.waiting.get(key) ?? [];
  state.waiting.delete(key);
  for (const resolve of list) resolve();
}

function publish(stored: StoredFetch): void {
  const info = infoOf(stored);
  applyBackgroundFetch(info);
  state.broadcast?.(info);
}

async function dispatchResult(key: string): Promise<void> {
  const { fire, dispatched } = state;
  if (fire == null) return;
  const didDispatch = await didRunClaimed(fetchClaim(key), async () => {
    const started = changeOne(key, (stored) => {
      if (stored.result === "" || stored.isDispatched) return false;
      stored.isDispatched = true;
      return true;
    });
    if (started == null) return false;
    const { result: stored } = started;
    if (stored == null) return true;
    dispatched.add(key);
    let isSent = true;
    try {
      await fire(stored.scope, resultEvent(stored), {
        registration: infoOf(stored),
      });
    } catch {
      isSent = false;
    }
    const ended = await records.settle((list) => {
      const entry = list.find((other) => other.key === key);
      if (entry == null) return null;
      if (isSent) entry.recordsAvailable = false;
      else entry.isDispatched = false;
      return entry;
    });
    if (!isSent) dispatched.delete(key);
    else if (ended != null) publish(ended);
    return true;
  });
  if (!didDispatch) retry(() => void dispatchResult(key), CLAIM_RETRY_DELAY);
}

function apply(snapshot: BackgroundFetchState): void {
  const { key } = snapshot;
  const applied = records.change((list) => {
    const stored = list.find((entry) => entry.key === key);
    if (stored == null) return null;
    const isOpen = stored.result === "";
    applySnapshot(stored, snapshot);
    return { stored, isOpen };
  });
  if (applied == null) {
    if (snapshot.isFinished) retry(() => apply(snapshot), RECORDS_RETRY_DELAY);
    return;
  }
  if (applied.result == null) {
    Native.discard(key);
    return;
  }
  const { stored, isOpen } = applied.result;
  if (isOpen) publish(stored);
  wake(key);
  if (stored.result !== "" && !stored.isDispatched) void dispatchResult(key);
}

export async function startBackgroundFetch(
  scope: string,
  id: string,
  requests: Array<RequestWire>,
  options: UIOptions & { downloadTotal: number },
): Promise<BackgroundFetchInfo> {
  const isTaken = (list: Array<StoredFetch>): boolean =>
    list.some(
      (entry) =>
        entry.scope === scope && entry.id === id && !entry.isDispatched,
    );
  const list = records.current();
  if (list == null)
    throw new TypeError("Failed to store registration due to I/O error.");
  if (isTaken(list))
    throw new TypeError("There already is a registration for the given id.");
  useFamily("background-fetch");
  let uploadTotal = 0;
  for (const request of requests) uploadTotal += request.body?.byteLength ?? 0;
  const stored: StoredFetch = {
    key: crypto.randomUUID(),
    scope,
    id,
    uploadTotal,
    uploaded: 0,
    downloadTotal: options.downloadTotal,
    downloaded: 0,
    result: "",
    failureReason: "",
    recordsAvailable: true,
    requests: requests.map(({ url, method, headers }) => ({
      url,
      method,
      headers,
    })),
    title: options.title ?? "",
    icon: options.icons[0]?.src ?? "",
    state: null,
    isDispatched: false,
  };
  await Native.start({
    key: stored.key,
    title: stored.title,
    icon: stored.icon,
    downloadTotal: stored.downloadTotal,
    requests: requests.map((request) => ({
      url: request.url,
      method: request.method,
      headers: request.headers,
      body: request.body,
    })),
  });
  const added = records.change((current) => {
    if (isTaken(current)) return false;
    current.push(stored);
    return true;
  });
  if (added?.result === true) return infoOf(stored);
  Native.abort(stored.key);
  Native.discard(stored.key);
  throw new TypeError(
    added == null
      ? "Failed to store registration due to I/O error."
      : "There already is a registration for the given id.",
  );
}

export async function backgroundFetchOf(
  scope: string,
  id: string,
): Promise<BackgroundFetchInfo | null> {
  const found = entries("get registration").find(
    (entry) => entry.scope === scope && entry.id === id && !entry.isDispatched,
  );
  return found == null ? null : infoOf(found);
}

export async function backgroundFetchIds(
  scope: string,
): Promise<Array<string>> {
  return entries("get registration IDs")
    .filter((entry) => entry.scope === scope && !entry.isDispatched)
    .map((entry) => entry.id);
}

export async function isBackgroundFetchAborted(key: string): Promise<boolean> {
  const changed = changeOne(key, (stored) => {
    if (stored.result !== "") return false;
    stored.result = "failure";
    stored.failureReason = "aborted";
    return true;
  });
  if (changed == null)
    throw new DOMException(
      "Failed to abort registration due to I/O error.",
      "AbortError",
    );
  const { result: aborted } = changed;
  if (aborted == null) return false;
  Native.abort(key);
  publish(aborted);
  wake(key);
  void dispatchResult(key);
  return true;
}

function isSettled(stored: StoredFetch, index: number): boolean {
  const outcome = stored.state?.outcomes[index];
  return (
    stored.failureReason === "aborted" ||
    stored.state?.isFinished === true ||
    (outcome != null && (outcome.status > 0 || outcome.error !== ""))
  );
}

async function settled(
  key: string,
  index: number,
): Promise<StoredFetch | undefined> {
  const find = (): StoredFetch | undefined =>
    records.tryRead()?.find((entry) => entry.key === key);
  let stored = find();
  while (stored != null && !isSettled(stored, index)) {
    await new Promise<void>((resolve) => {
      const list = state.waiting.get(key) ?? [];
      list.push(resolve);
      state.waiting.set(key, list);
    });
    stored = find();
  }
  return stored;
}

export async function backgroundFetchResponse(
  key: string,
  index: number,
): Promise<ResponseWire> {
  const stored = await settled(key, index);
  if (stored == null)
    return { kind: "error", name: "UnknownError", message: "" };
  return responseOf(stored, index, async () => Native.body(key, index));
}

export async function updateBackgroundFetchUI(
  key: string,
  options: UIOptions,
): Promise<void> {
  const updated = changeOne(key, (stored) => {
    if (options.title != null) stored.title = options.title;
    if (options.icons.length > 0) stored.icon = options.icons[0]!.src;
    return true;
  })?.result;
  if (updated != null) Native.update(key, updated.title, updated.icon);
}

function drop(isDropped: (entry: StoredFetch) => boolean): void {
  const dropped = records.change((list) => {
    const out = list.filter((entry) => isDropped(entry));
    list.splice(
      0,
      list.length,
      ...list.filter((entry) => !out.includes(entry)),
    );
    return out;
  });
  if (dropped == null) return;
  for (const entry of dropped.result) {
    if (entry.result === "") Native.abort(entry.key);
    Native.discard(entry.key);
  }
}

export function forgetBackgroundFetch(scope: string): void {
  drop((entry) => entry.scope === scope);
}

function isElsewhere({ key }: StoredFetch): boolean {
  return !state.dispatched.has(key) && isClaimed(fetchClaim(key));
}

function resume(): void {
  const list = records.current();
  if (list == null) {
    retry(resume, RECORDS_RETRY_DELAY);
    return;
  }
  if (list.some((entry) => isElsewhere(entry)))
    retry(resume, CLAIM_RETRY_DELAY);
  drop(
    (entry) =>
      entry.isDispatched &&
      !state.dispatched.has(entry.key) &&
      !isElsewhere(entry),
  );
  void (async () => {
    const snapshots = await Native.states();
    for (const snapshot of snapshots) apply(snapshot);
    const current = records.current() ?? [];
    for (const { key, result, isDispatched } of current)
      if (result !== "" && !isDispatched) void dispatchResult(key);
  })();
}

export function listenToBackgroundFetch(
  fire: Fire,
  broadcast: Broadcast,
): void {
  records.reset();
  state.waiting.clear();
  state.dispatched = new Set();
  state.run += 1;
  if (!Native.supported) return;
  const isListening = state.fire != null;
  state.fire = fire;
  state.broadcast = broadcast;
  if (!isListening) {
    Native.on("progressed", apply);
    Native.on("clicked", (key) => {
      const stored = records.tryRead()?.find((entry) => entry.key === key);
      if (stored != null)
        void state.fire?.(stored.scope, "backgroundfetchclick", {
          registration: infoOf(stored),
        });
    });
  }
  resume();
}
