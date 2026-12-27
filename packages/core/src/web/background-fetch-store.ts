import type {
  BackgroundFetchInfo,
  FailureReason,
  ResponseWire,
} from "./background-fetch-objects.ts";
import type { BackgroundFetchState } from "./background-fetch.native.ts";
import type { RecordStore } from "./engine-records.ts";
import { EngineRecords } from "./engine-records.ts";

export type StoredFetch = BackgroundFetchInfo & {
  title: string;
  icon: string;
  state: BackgroundFetchState | null;
  isDispatched: boolean;
};

export const FETCH_KEY = "nativium:background-fetch";

export function fetchClaim(key: string): string {
  return JSON.stringify([FETCH_KEY, key]);
}

export function fetchRecords(
  store: RecordStore,
): EngineRecords<Array<StoredFetch>> {
  return new EngineRecords(store, parseFetches, (list) =>
    list.length === 0 ? null : JSON.stringify(list),
  );
}

function parseFetches(text: string | null): Array<StoredFetch> {
  if (text == null || text === "") return [];
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? (parsed as Array<StoredFetch>) : [];
  } catch {
    return [];
  }
}

export function infoOf(stored: StoredFetch): BackgroundFetchInfo {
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

export function isOk(status: number): boolean {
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

export function applySnapshot(
  stored: StoredFetch,
  snapshot: BackgroundFetchState,
): void {
  stored.state = snapshot;
  if (stored.result !== "") return;
  stored.downloaded = snapshot.downloaded;
  stored.uploaded = snapshot.uploaded;
  if (!snapshot.isFinished) {
    return;
  }

  stored.failureReason = failureOf(snapshot);
  stored.result = stored.failureReason === "" ? "success" : "failure";
}

export function resultEvent(stored: StoredFetch): string {
  if (stored.failureReason === "") return "backgroundfetchsuccess";
  return stored.failureReason === "aborted"
    ? "backgroundfetchabort"
    : "backgroundfetchfail";
}

export async function responseOf(
  stored: StoredFetch,
  index: number,
  body: () => Promise<ArrayBuffer>,
): Promise<ResponseWire> {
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
    body: isKept ? await body() : new ArrayBuffer(0),
  };
}
