import { expect, it, vi } from "vitest";
import type { Host } from "#host";
import type { XMLHttpRequest } from "#web/xhr";

const calls: Array<[string, string, number]> = [];
const replies: Array<string> = [];
const host: Host = {
  apply: () => {},
  baseURL: "https://app.test/",
  requestSync: (method, url, _headers, _body, timeout) => {
    calls.push([method, url, timeout]);
    const json =
      replies.shift() ??
      JSON.stringify({
        status: 200,
        statusText: "OK",
        url,
        headers: [["content-length", "2"]],
      });
    return [json, new TextEncoder().encode("ok").buffer];
  },
};

async function freshDocument(from = host): Promise<typeof XMLHttpRequest> {
  calls.length = 0;
  replies.length = 0;
  vi.resetModules();
  const { createFetch } = await import("#web/fetch");
  createFetch(from);
  const xhr = await import("#web/xhr");
  return xhr.XMLHttpRequest;
}

function attempt(body: () => unknown): unknown {
  try {
    return body();
  } catch (error) {
    return `${(error as Error).name}: ${(error as Error).message}`;
  }
}

it("blocks a synchronous request on the main thread as Chromium does", async () => {
  const Xhr = await freshDocument();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const events: Array<string> = [];
  const xhr = new Xhr();
  for (const type of ["readystatechange", "loadstart", "progress", "load"])
    xhr.addEventListener(type, () => {
      events.push(`${type}:${xhr.readyState}`);
    });
  xhr.open("GET", "https://app.test/a", false);
  xhr.send();
  const again = new Xhr();
  again.open("GET", "https://app.test/b", false);
  again.send();
  expect([xhr.status, xhr.responseText, events]).toEqual([
    200,
    "ok",
    ["readystatechange:1", "readystatechange:4", "load:4"],
  ]);
  expect(calls).toEqual([
    ["GET", "https://app.test/a", 5000],
    ["GET", "https://app.test/b", 5000],
  ]);
  expect(warn.mock.calls).toEqual([
    [
      "[Deprecation] Synchronous XMLHttpRequest on the main thread is deprecated because of its detrimental effects to the end user's experience. For more help, check https://xhr.spec.whatwg.org/.",
    ],
  ]);
  warn.mockRestore();
});

it("rejects a timeout or a response type on the main thread", async () => {
  const Xhr = await freshDocument();
  const xhr = new Xhr();
  const timed = new Xhr();
  timed.timeout = 10;
  const typed = new Xhr();
  typed.responseType = "json";
  expect([
    attempt(() => {
      xhr.open("GET", "https://app.test/", false);
      xhr.timeout = 10;
    }),
    attempt(() => {
      xhr.responseType = "json";
    }),
    attempt(() => {
      timed.open("GET", "https://app.test/", false);
    }),
    attempt(() => {
      typed.open("GET", "https://app.test/", false);
    }),
  ]).toEqual([
    "InvalidAccessError: Failed to set the 'timeout' property on 'XMLHttpRequest': Timeouts cannot be set for synchronous requests made from a document.",
    "InvalidAccessError: Failed to set the 'responseType' property on 'XMLHttpRequest': The response type cannot be changed for synchronous requests made from a document.",
    "InvalidAccessError: Failed to execute 'open' on 'XMLHttpRequest': Synchronous requests must not set a timeout.",
    "InvalidAccessError: Failed to execute 'open' on 'XMLHttpRequest': Synchronous requests from a document must not set a response type.",
  ]);
});

it("fails a main-thread request that hits the limit with a network error", async () => {
  const Xhr = await freshDocument();
  replies.push(JSON.stringify({ error: "timed out", isTimeout: true }));
  const xhr = new Xhr();
  xhr.open("GET", "https://app.test/slow", false);
  expect([attempt(() => xhr.send()), xhr.readyState, xhr.status]).toEqual([
    "NetworkError: Failed to execute 'send' on 'XMLHttpRequest': Failed to load 'https://app.test/slow'.",
    4,
    0,
  ]);
});

it("gives the host a timeout that its timers hold", async () => {
  const Xhr = await freshDocument({ ...host, worker: {} } as Host);
  for (const timeout of [Infinity, NaN, -1, 1e300, 2 ** 31, 1.5, 2 ** 31 - 1]) {
    const xhr = new Xhr();
    xhr.open("GET", "https://app.test/a", false);
    xhr.timeout = timeout;
    xhr.send();
  }
  expect(calls.map((call) => call[2])).toEqual([
    0,
    0,
    2 ** 31 - 1,
    0,
    2 ** 31 - 1,
    1,
    2 ** 31 - 1,
  ]);
});
