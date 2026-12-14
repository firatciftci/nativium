import { nativeHost } from "#connection";
import { useFamily } from "#native/linked";
import type {
  BackgroundFetchInfo,
  FailureReason,
  RequestWire,
  ResponseWire,
  UIOptions,
} from "./background-fetch-objects.ts";
import type { BackgroundFetchState } from "./background-fetch.native.ts";
import { applyBackgroundFetch } from "./background-fetch-objects.ts";
import Native from "./background-fetch.native.ts";

type Stored = BackgroundFetchInfo & {
  title: string;
  icon: string;
  state: BackgroundFetchState | null;
  isDispatched: boolean;
};

type Fire = (
  scope: string,
  type: string,
  init: Record<string, unknown>,
) => Promise<boolean | null>;

type Broadcast = (info: BackgroundFetchInfo) => void;

const STORE_KEY = "nativium:background-fetch";

const state: {
  loaded: Array<Stored> | null;
  fire: Fire | null;
  broadcast: Broadcast | null;
  waiting: Map<string, Array<() => void>>;
} = { loaded: null, fire: null, broadcast: null, waiting: new Map() };

function entries(): Array<Stored> {
  if (state.loaded != null) return state.loaded;
  let loaded: Array<Stored> = [];
  try {
    const text = nativeHost()?.cache?.load();
    const all = JSON.parse(text == null || text === "" ? "{}" : text) as Record<
      string,
      string
    >;
    const stored = all[STORE_KEY];
    if (stored != null) loaded = JSON.parse(stored) as Array<Stored>;
  } catch {}
  state.loaded = loaded;
  return loaded;
}

function persist(): void {
  const list = entries();
  nativeHost()?.cache?.set(
    STORE_KEY,
    list.length === 0 ? null : JSON.stringify(list),
  );
}

function infoOf(stored: Stored): BackgroundFetchInfo {
  return {
    key: stored.key,
    scope: stored.scope,
    id: stored.id,
    uploadTotal: stored.uploadTotal,
    uploaded: stored.uploaded,
    downloadTotal: stored.downloadTotal,
    downloaded: stored.downloaded,
    result: stored.result,
    failureReason: stored.failureReason,
    recordsAvailable: stored.recordsAvailable,
    requests: stored.requests,
  };
}

function isOk(status: number): boolean {
  return status >= 200 && status <= 299;
}

function failureOf(snapshot: BackgroundFetchState): FailureReason {
  if (snapshot.failure !== "") return snapshot.failure as FailureReason;
  for (const outcome of snapshot.outcomes)
    if (outcome.error !== "") return "fetch-error";
  for (const outcome of snapshot.outcomes)
    if (!isOk(outcome.status)) return "bad-status";
  return "";
}

function wake(key: string): void {
  const list = state.waiting.get(key) ?? [];
  state.waiting.delete(key);
  for (const resolve of list) resolve();
}

function publish(stored: Stored): void {
  const info = infoOf(stored);
  applyBackgroundFetch(info);
  state.broadcast?.(info);
}

async function dispatchResult(stored: Stored): Promise<void> {
  if (stored.isDispatched || state.fire == null) return;
  stored.isDispatched = true;
  persist();
  const type =
    stored.failureReason === ""
      ? "backgroundfetchsuccess"
      : stored.failureReason === "aborted"
        ? "backgroundfetchabort"
        : "backgroundfetchfail";
  await state.fire(stored.scope, type, { registration: infoOf(stored) });
  stored.recordsAvailable = false;
  persist();
  publish(stored);
}

function apply(snapshot: BackgroundFetchState): void {
  const stored = entries().find((entry) => entry.key === snapshot.key);
  if (stored == null) {
    Native.discard(snapshot.key);
    return;
  }
  stored.state = snapshot;
  if (stored.result === "") {
    stored.downloaded = snapshot.downloaded;
    stored.uploaded = snapshot.uploaded;
    if (snapshot.isFinished) {
      stored.failureReason = failureOf(snapshot);
      stored.result = stored.failureReason === "" ? "success" : "failure";
    }
    publish(stored);
  }
  persist();
  wake(stored.key);
  if (stored.result !== "") void dispatchResult(stored);
}

export async function startBackgroundFetch(
  scope: string,
  id: string,
  requests: Array<RequestWire>,
  options: UIOptions & { downloadTotal: number },
): Promise<BackgroundFetchInfo> {
  const list = entries();
  if (
    list.some(
      (entry) =>
        entry.scope === scope && entry.id === id && !entry.isDispatched,
    )
  )
    throw new TypeError("There already is a registration for the given id.");
  useFamily("background-fetch");
  let uploadTotal = 0;
  for (const request of requests) uploadTotal += request.body?.byteLength ?? 0;
  const stored: Stored = {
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
  list.push(stored);
  persist();
  return infoOf(stored);
}

export async function backgroundFetchOf(
  scope: string,
  id: string,
): Promise<BackgroundFetchInfo | null> {
  const found = entries().find(
    (entry) => entry.scope === scope && entry.id === id && !entry.isDispatched,
  );
  return found == null ? null : infoOf(found);
}

export async function backgroundFetchIds(
  scope: string,
): Promise<Array<string>> {
  return entries()
    .filter((entry) => entry.scope === scope && !entry.isDispatched)
    .map((entry) => entry.id);
}

export async function isBackgroundFetchAborted(key: string): Promise<boolean> {
  const stored = entries().find((entry) => entry.key === key);
  if (stored?.result !== "") return false;
  stored.result = "failure";
  stored.failureReason = "aborted";
  persist();
  Native.abort(key);
  publish(stored);
  wake(key);
  void dispatchResult(stored);
  return true;
}

async function settled(stored: Stored, index: number): Promise<void> {
  const isSettled = (): boolean => {
    const outcome = stored.state?.outcomes[index];
    return (
      stored.failureReason === "aborted" ||
      stored.state?.isFinished === true ||
      (outcome != null && (outcome.status > 0 || outcome.error !== ""))
    );
  };
  while (!isSettled())
    await new Promise<void>((resolve) => {
      const list = state.waiting.get(stored.key) ?? [];
      list.push(resolve);
      state.waiting.set(stored.key, list);
    });
}

export async function backgroundFetchResponse(
  key: string,
  index: number,
): Promise<ResponseWire> {
  const stored = entries().find((entry) => entry.key === key);
  if (stored == null)
    return { kind: "error", name: "UnknownError", message: "" };
  await settled(stored, index);
  const outcome = stored.state?.outcomes[index];
  const isAborted = stored.failureReason === "aborted";
  if (isAborted || outcome == null || outcome.status <= 0) {
    return {
      kind: "error",
      name: isAborted ? "AbortError" : "UnknownError",
      message: isAborted
        ? "The fetch was aborted before the record was processed."
        : "The response is not available.",
    };
  }
  const isKept =
    isOk(outcome.status) && stored.failureReason !== "download-total-exceeded";
  return {
    kind: "response",
    status: outcome.status,
    statusText: "",
    url: outcome.url,
    headers: outcome.headers.map(([name = "", value = ""]) => [name, value]),
    body: isKept ? await Native.body(key, index) : new ArrayBuffer(0),
  };
}

export async function updateBackgroundFetchUI(
  key: string,
  options: UIOptions,
): Promise<void> {
  const stored = entries().find((entry) => entry.key === key);
  if (stored == null) return;
  if (options.title != null) stored.title = options.title;
  if (options.icons.length > 0) stored.icon = options.icons[0]!.src;
  persist();
  Native.update(key, stored.title, stored.icon);
}

export function forgetBackgroundFetch(scope: string): void {
  const list = entries();
  for (const entry of list)
    if (entry.scope === scope) {
      if (entry.result === "") Native.abort(entry.key);
      Native.discard(entry.key);
    }
  state.loaded = list.filter((entry) => entry.scope !== scope);
  persist();
}

export function listenToBackgroundFetch(
  fire: Fire,
  broadcast: Broadcast,
): void {
  state.loaded = null;
  state.waiting.clear();
  if (!Native.supported) return;
  const isListening = state.fire != null;
  state.fire = fire;
  state.broadcast = broadcast;
  const list = entries();
  const finished = list.filter((entry) => entry.isDispatched);
  if (finished.length > 0) {
    for (const entry of finished) Native.discard(entry.key);
    state.loaded = list.filter((entry) => !entry.isDispatched);
    persist();
  }
  if (!isListening) {
    Native.on("progressed", apply);
    Native.on("clicked", (key) => {
      const stored = entries().find((entry) => entry.key === key);
      if (stored != null)
        void state.fire?.(stored.scope, "backgroundfetchclick", {
          registration: infoOf(stored),
        });
    });
  }
  void (async () => {
    const snapshots = await Native.states();
    for (const snapshot of snapshots) apply(snapshot);
    for (const entry of entries())
      if (entry.result !== "" && !entry.isDispatched)
        void dispatchResult(entry);
  })();
}
