import { afterEach, expect, it, vi } from "vitest";
import { HeadlessData } from "#headless-data";
import { launch } from "./storage-host.ts";

const COUNT = 3000;

afterEach(() => {
  vi.restoreAllMocks();
});

async function openStore(): Promise<IDBDatabase> {
  const { indexedDB } = launch(new HeadlessData());
  const request = indexedDB.open("queue", 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore("store");
  };
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () =>
      reject(request.error ?? new Error("failed")),
    );
  });
}

function watchShifts(): () => number {
  let longest = 0;
  const shift = Reflect.get(Array.prototype, "shift") as () => unknown;
  vi.spyOn(Array.prototype, "shift").mockImplementation(function (
    this: Array<unknown>,
  ) {
    longest = Math.max(longest, this.length);
    return Reflect.apply(shift, this, []);
  });
  return () => longest;
}

function send(
  store: IDBObjectStore,
  log: Array<string>,
  onSuccess: (key: number) => void = () => {},
): void {
  for (let key = 0; key < COUNT; key++) {
    const request = store.put(key, key);
    request.addEventListener("success", () => {
      log.push(`put ${key}`);
      onSuccess(key);
    });
    request.addEventListener("error", (event) => {
      event.preventDefault();
      log.push(`${request.error?.name} ${key}`);
    });
  }
}

const puts = (from: number, to: number, name = "put"): Array<string> =>
  Array.from({ length: to - from }, (_, index) => `${name} ${from + index}`);

it("runs many requests of one transaction in order, also those added on the way, without moving the rest each time", async () => {
  const database = await openStore();
  const longest = watchShifts();
  const transaction = database.transaction("store", "readwrite");
  const store = transaction.objectStore("store");
  const log: Array<string> = [];
  send(store, log, (key) => {
    if (key % 1000 !== 0) return;
    store.get(key).addEventListener("success", () => {
      log.push(`get ${key}`);
    });
  });
  await new Promise((resolve) => {
    transaction.addEventListener("complete", resolve);
  });
  expect(log).toEqual([...puts(0, COUNT), "get 0", "get 1000", "get 2000"]);
  expect(longest()).toBeLessThan(100);
});

it("fails the requests that are left, in order, when a transaction is aborted halfway", async () => {
  const database = await openStore();
  const longest = watchShifts();
  const transaction = database.transaction("store", "readwrite");
  const log: Array<string> = [];
  const half = COUNT / 2;
  send(transaction.objectStore("store"), log, (key) => {
    if (key === half) transaction.abort();
  });
  await new Promise((resolve) => {
    transaction.addEventListener("abort", resolve);
  });
  expect(log).toEqual([
    ...puts(0, half + 1),
    ...puts(half + 1, COUNT, "AbortError"),
  ]);
  expect(longest()).toBeLessThan(100);
});
