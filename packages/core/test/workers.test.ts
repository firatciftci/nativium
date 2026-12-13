import type { IncomingMessage, ServerResponse } from "node:http";
import { render } from "@nativium/svelte/headless";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { internals } from "#headless-internals";
import { nativeHost } from "#renderer";
import { structuredClone } from "#web/clone";
import { DOMException } from "#web/events";
import { createFetch } from "#web/fetch";
import { Blob } from "#web/form-data";
import { XMLHttpRequest } from "#web/xhr";
import Counter from "./fixtures/Counter.svelte";
import { errorProbes } from "./fixtures/error-probes.ts";
import Echo from "./fixtures/workers/echo.ts?worker";
import echoURL from "./fixtures/workers/echo.ts?worker&url";
import SpecWorker from "./fixtures/workers/spec.ts?worker";

type Listener = { addEventListener: EventTarget["addEventListener"] };

function cookieJar(request: IncomingMessage, response: ServerResponse): void {
  const url = new URL(request.url ?? "/", "http://localhost");
  const headers: Record<string, string> = {
    "access-control-allow-origin": request.headers.origin ?? "*",
    "access-control-allow-credentials": "true",
  };
  if (url.pathname === "/set") {
    response.writeHead(200, {
      ...headers,
      "set-cookie": `${url.searchParams.get("name") ?? "x"}=1; Path=/`,
    });
    response.end("set");
    return;
  }
  response.writeHead(200, headers);
  response.end(request.headers.cookie ?? "-");
}

const session: { app: Headless | null } = { app: null };

beforeEach(() => {
  session.app = render(Counter);
});

afterEach(async () => {
  await session.app?.destroy();
});

async function next<T>(target: Listener, type = "message"): Promise<T> {
  return new Promise((resolve) => {
    target.addEventListener(type, (event) => resolve(event as T), {
      once: true,
    });
  });
}

async function reply<T>(target: Listener): Promise<T> {
  const event = await next<MessageEvent<T>>(target);
  return event.data;
}

function lab(name = ""): Worker {
  return new Worker(new URL("fixtures/workers/lab.ts", import.meta.url), {
    type: "module",
    name,
  });
}

function fixture(file: string): string {
  return pathToFileURL(
    path.join(import.meta.dirname, "fixtures", "workers", file),
  ).href;
}

describe("structuredClone", () => {
  it("keeps types, identity, and cycles", () => {
    const shared = new ArrayBuffer(8);
    const holes: Array<number> = [];
    holes[0] = 1;
    holes[2] = 3;
    const value: Record<string, unknown> = {
      date: new Date(5),
      regexp: /a+/gi,
      map: new Map<unknown, unknown>([[1, { one: 1 }]]),
      set: new Set(["a"]),
      big: 10n ** 20n,
      specials: [NaN, -0, Infinity, undefined],
      views: [new Uint8Array(shared, 2, 3), new Float64Array(shared)],
      holes,
      error: new RangeError("far", { cause: "near" }),
      exception: new DOMException("gone", "NotFoundError"),
      boxed: new Object("text"),
      blob: new Blob(["hi"], { type: "text/plain" }),
    };
    value.self = value;
    const copy = structuredClone(value) as typeof value;
    expect(copy).not.toBe(value);
    expect(copy.self).toBe(copy);
    expect(copy.date).toEqual(new Date(5));
    expect(String(copy.regexp)).toBe("/a+/gi");
    expect(copy.map).toEqual(new Map([[1, { one: 1 }]]));
    expect(copy.set).toEqual(new Set(["a"]));
    expect(copy.big).toBe(10n ** 20n);
    expect(Object.is((copy.specials as Array<number>)[1], -0)).toBe(true);
    expect(copy.specials).toEqual([NaN, -0, Infinity, undefined]);
    const [small, wide] = copy.views as [Uint8Array, Float64Array];
    expect(small.buffer).toBe(wide.buffer);
    expect([small.byteOffset, small.length]).toEqual([2, 3]);
    expect(1 in (copy.holes as Array<number>)).toBe(false);
    expect(copy.error).toBeInstanceOf(RangeError);
    expect((copy.error as Error).cause).toBe("near");
    expect(copy.exception).toBeInstanceOf(DOMException);
    expect(copy.exception).toMatchObject({
      name: "NotFoundError",
      message: "gone",
    });
    expect(String(copy.boxed)).toBe("text");
    expect((copy.blob as Blob).type).toBe("text/plain");
  });

  it("throws DataCloneError for functions and detaches transferred buffers", () => {
    expect(() => structuredClone({ run: () => 1 })).toThrow(
      "Failed to execute 'structuredClone' on 'Window': () => 1 could not be cloned.",
    );
    try {
      structuredClone(Symbol("x"));
    } catch (error) {
      expect(error).toBeInstanceOf(DOMException);
      expect((error as DOMException).name).toBe("DataCloneError");
    }
    const buffer = new Uint8Array([1, 2]).buffer;
    const moved = structuredClone(buffer, {
      transfer: [buffer],
    }) as ArrayBuffer;
    expect(buffer.byteLength).toBe(0);
    expect([...new Uint8Array(moved)]).toEqual([1, 2]);
    const fresh = new ArrayBuffer(1);
    expect(() => structuredClone(1, { transfer: [fresh, fresh] })).toThrow(
      "ArrayBuffer at index 1 is a duplicate of an earlier ArrayBuffer.",
    );
  });

  it("keeps resizable buffers and length-tracking views", () => {
    const buffer = new ArrayBuffer(4, { maxByteLength: 8 });
    new Uint8Array(buffer).set([1, 2, 3, 4]);
    const copy = structuredClone(buffer) as ArrayBuffer;
    expect([copy.resizable, copy.byteLength, copy.maxByteLength]).toEqual([
      true,
      4,
      8,
    ]);
    expect([...new Uint8Array(copy)]).toEqual([1, 2, 3, 4]);
    const views = structuredClone({
      buffer,
      tracking: new Uint8Array(buffer, 1),
      fixed: new Uint8Array(buffer, 1, 2),
      trackingData: new DataView(buffer, 1),
      fixedData: new DataView(buffer, 1, 1),
    }) as {
      buffer: ArrayBuffer;
      tracking: Uint8Array;
      fixed: Uint8Array;
      trackingData: DataView;
      fixedData: DataView;
    };
    views.buffer.resize(8);
    expect([
      views.tracking.length,
      views.fixed.length,
      views.trackingData.byteLength,
      views.fixedData.byteLength,
      views.tracking.buffer === views.buffer,
    ]).toEqual([7, 2, 7, 1, true]);
    expect([...new Uint8Array(buffer)]).toEqual([1, 2, 3, 4]);
    const shrinking = new ArrayBuffer(4, { maxByteLength: 8 });
    const outside = new Uint8Array(shrinking, 2, 2);
    shrinking.resize(1);
    expect(() => structuredClone(outside)).toThrow(
      "Failed to execute 'structuredClone' on 'Window': [object Object] could not be cloned.",
    );
    shrinking.resize(4);
    const outsideData = new DataView(shrinking, 0, 3);
    shrinking.resize(1);
    expect(() => structuredClone(outsideData)).toThrow(
      "Failed to execute 'structuredClone' on 'Window': #<DataView> could not be cloned.",
    );
    const transferred = new ArrayBuffer(4, { maxByteLength: 8 });
    const moved = structuredClone(transferred, {
      transfer: [transferred],
    }) as ArrayBuffer;
    expect([
      moved.resizable,
      moved.maxByteLength,
      transferred.detached,
    ]).toEqual([true, 8, true]);
  });
});

describe("workers", () => {
  it("echoes structured data through a module worker", async () => {
    const worker = lab();
    const value = { list: [1, "two", new Map([["k", new Set([3])]])] };
    worker.postMessage({ op: "echo", value });
    expect(await reply(worker)).toEqual(value);
    worker.terminate();
  });

  it("runs ?worker imports and exposes their URL", async () => {
    const worker = new Echo({ name: "echo" });
    worker.postMessage("hi");
    expect(await reply(worker)).toEqual({ echoed: "hi" });
    worker.terminate();
    expect(echoURL).toMatch(/^file:.*echo-\w+\.js$/);
  });

  it("refuses a native module call from a worker", async () => {
    const worker = new SpecWorker();
    worker.postMessage(null);
    expect(await reply(worker)).toEqual({ name: "NotSupportedError" });
    worker.terminate();
  });

  it("gives the worker a global scope without the DOM", async () => {
    const worker = lab("named");
    worker.postMessage({ op: "scope" });
    expect(await reply(worker)).toMatchObject({
      name: "named",
      href: expect.stringMatching(/^file:.*lab-\w+\.js$/) as string,
      isScope: true,
      isScopePrototype: true,
      isEventTarget: true,
      tag: "[object DedicatedWorkerGlobalScope]",
      hasDocument: false,
      hasStorage: false,
      language: "en-US",
      random: 4,
      encoded: 3,
      url: "https://example.com/x/a/b",
    });
    worker.terminate();
  });

  it("transfers ArrayBuffers both ways", async () => {
    const worker = lab();
    const buffer = new Uint8Array([1, 2, 3]).buffer;
    worker.postMessage({ op: "transfer", value: buffer }, [buffer]);
    expect(buffer.byteLength).toBe(0);
    const back = await reply<ArrayBuffer>(worker);
    expect([...new Uint8Array(back)]).toEqual([42, 2, 3]);
    expect(await reply(worker)).toBe(0);
    worker.terminate();
  });

  it("reports uncaught errors as error events unless the worker handles them", async () => {
    const worker = lab();
    worker.postMessage({ op: "throw", value: "boom" });
    const event = await next<ErrorEvent>(worker, "error");
    expect(event.message).toBe("Uncaught Error: boom");
    event.preventDefault();
    const errors: Array<string> = [];
    worker.addEventListener("error", (error) => {
      errors.push(error.message);
    });
    worker.postMessage({ op: "handled", value: "quiet" });
    worker.postMessage({ op: "echo", value: "after" });
    expect(await reply(worker)).toBe("after");
    expect(errors).toEqual([]);
    worker.terminate();
  });

  it("fires a plain error event when the script fails to load or throws at start", async () => {
    const missing = new Worker(fixture("missing.js"));
    const failed = await next<Event>(missing, "error");
    expect(failed).not.toBeInstanceOf(ErrorEvent);
    expect(failed.cancelable).toBe(true);
    const broken = new Worker(fixture("broken.js"));
    const thrown = await next<ErrorEvent>(broken, "error");
    expect(thrown.message).toBe("Uncaught TypeError: broken at start");
    thrown.preventDefault();
    broken.terminate();
  });

  it("terminates a busy worker", async () => {
    const worker = lab();
    worker.postMessage({ op: "echo", value: "started" });
    expect(await reply(worker)).toBe("started");
    worker.postMessage({ op: "spin" });
    expect(await reply(worker)).toBe("spinning");
    expect(
      session.app == null ? null : internals(session.app).workers.count,
    ).toBe(1);
    worker.terminate();
    expect(
      session.app == null ? null : internals(session.app).workers.count,
    ).toBe(0);
    worker.postMessage({ op: "echo", value: "ignored" });
  });

  it("stops after self.close()", async () => {
    const worker = lab();
    const seen: Array<unknown> = [];
    worker.addEventListener("message", (event) => {
      seen.push(event.data);
    });
    worker.postMessage({ op: "close" });
    if (session.app != null) await internals(session.app).workers.idle();
    const channel = new MessageChannel();
    channel.port2.start();
    channel.port1.postMessage("flushed");
    expect(await reply(channel.port2)).toBe("flushed");
    expect(seen).toEqual(["closing", "after close"]);
    expect(
      session.app == null ? null : internals(session.app).workers.count,
    ).toBe(0);
  });

  it("passes MessagePorts in both directions", async () => {
    const worker = lab();
    const channel = new MessageChannel();
    worker.postMessage({ op: "port" }, [channel.port2]);
    channel.port1.postMessage(21);
    channel.port1.start();
    expect(await reply(channel.port1)).toBe(42);
    worker.postMessage({ op: "channel" });
    const event = await next<MessageEvent>(worker);
    const [port] = event.ports;
    expect(event.data).toBe("port");
    port?.start();
    port?.postMessage("hey");
    expect(await reply(port!)).toBe("hey!");
    expect(() => {
      channel.port1.postMessage(1, [channel.port1]);
    }).toThrow("Port at index 0 contains the source port.");
    worker.terminate();
  });

  it("broadcasts between the page and a worker", async () => {
    const worker = lab();
    worker.postMessage({ op: "broadcast", value: "news" });
    expect(await reply(worker)).toBe("listening");
    const channel = new BroadcastChannel("news");
    channel.postMessage("hello");
    expect(await reply(channel)).toBe("worker heard hello");
    channel.close();
    worker.terminate();
  });

  it("runs classic workers with importScripts", async () => {
    const worker = new Worker(fixture("classic.js"));
    worker.postMessage(1);
    expect(await reply(worker)).toEqual({
      value: 2,
      error: `NetworkError: Failed to execute 'importScripts' on 'WorkerGlobalScope': The script at '${fixture("missing.js")}' failed to load.`,
    });
    worker.terminate();
  });

  it("fetches through the page's network", async () => {
    const server = createServer((_, response) => {
      response.setHeader("access-control-allow-origin", "*");
      response.end("from server");
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    const port =
      typeof address === "object" && address != null ? address.port : 0;
    const worker = lab();
    worker.postMessage({ op: "fetch", value: `http://localhost:${port}/` });
    expect(await reply(worker)).toBe("from server");
    worker.terminate();
    server.close();
  });

  it("sends synchronous XMLHttpRequests as Chromium does in a worker", async () => {
    const server = createServer((request, response) => {
      for (const name of [
        "access-control-allow-origin",
        "access-control-allow-headers",
        "access-control-expose-headers",
      ])
        response.setHeader(name, "*");
      const chunks: Array<Buffer> = [];
      request.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });
      request.on("end", () => {
        if (request.url === "/slow") {
          setTimeout(() => response.end("late"), 2000);
          return;
        }
        if (request.url === "/redirect") {
          response.writeHead(302, { location: "/echo" });
          response.end();
          return;
        }
        if (request.url === "/missing") {
          response.writeHead(404, "Nope");
          response.write("missing");
          response.end();
          return;
        }
        const body = JSON.stringify({
          method: request.method,
          body: Buffer.concat(chunks).toString("utf8"),
          type: request.headers["content-type"] ?? null,
          custom: request.headers["x-custom"] ?? null,
        });
        response.writeHead(200, {
          "content-type": "application/json",
          "content-length": String(Buffer.byteLength(body)),
          "x-test": "a",
        });
        response.end(body);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    const port =
      typeof address === "object" && address != null ? address.port : 0;
    const base = `http://localhost:${port}`;
    const worker = lab();
    worker.postMessage({ op: "sync", value: base });
    const echo = (method: string, body: string, type: string | null) =>
      JSON.stringify({
        method,
        body,
        type,
        custom: method === "POST" ? "1" : null,
      });
    expect(await reply(worker)).toEqual([
      [
        "get",
        [
          200,
          "OK",
          echo("GET", "", null),
          "a",
          "/echo",
          [
            "readystatechange:1",
            "readystatechange:4",
            "load:4:52/52/true",
            "loadend:4:52/52/true",
          ],
        ],
      ],
      [
        "post",
        [
          200,
          echo("POST", "hello", "text/plain;charset=UTF-8"),
          [
            "readystatechange:1",
            "readystatechange:4",
            "load:4:79/79/true",
            "loadend:4:79/79/true",
          ],
        ],
      ],
      ["redirect", [200, "/echo"]],
      [
        "missing",
        [
          404,
          "Nope",
          "missing",
          [
            "readystatechange:1",
            "readystatechange:4",
            "load:4:7/0/false",
            "loadend:4:7/0/false",
          ],
        ],
      ],
      [
        "unreachable",
        "NetworkError: Failed to execute 'send' on 'XMLHttpRequest': Failed to load 'http://127.0.0.1:1/x'.",
      ],
      [
        "timeout",
        `TimeoutError: Failed to execute 'send' on 'XMLHttpRequest': Failed to load '${base}/slow'.`,
      ],
      ["json", JSON.parse(echo("GET", "", null)) as unknown],
      [
        "abort",
        `NetworkError: Failed to execute 'send' on 'XMLHttpRequest': Failed to load '${base}/echo'.`,
      ],
      [
        "twice",
        "InvalidStateError: Failed to execute 'send' on 'XMLHttpRequest': The object's state must be OPENED.",
      ],
    ]);
    worker.terminate();
    server.closeAllConnections();
    server.close();
  });

  it("sends and stores cookies on synchronous requests by their credentials mode", async () => {
    const server = createServer(cookieJar);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    const port =
      typeof address === "object" && address != null ? address.port : 0;
    const worker = lab();
    worker.postMessage({ op: "cookies", value: `http://127.0.0.1:${port}` });
    expect(await reply(worker)).toEqual(["set", "-", "set", "-", "w=1", "w=1"]);
    worker.terminate();
    server.closeAllConnections();
    server.close();
  });

  it("sends cookies on a synchronous request from the page", async () => {
    const child = spawn(
      process.execPath,
      [
        "-e",
        `const { createServer } = require("node:http");
const server = createServer((request, response) => {
  const headers = { "access-control-allow-origin": request.headers.origin ?? "*", "access-control-allow-credentials": "true" };
  const url = new URL(request.url, "http://localhost");
  if (url.pathname === "/set") {
    response.writeHead(200, { ...headers, "set-cookie": url.searchParams.get("name") + "=1; Path=/" });
    response.end("set");
    return;
  }
  response.writeHead(200, headers);
  response.end(request.headers.cookie ?? "-");
}).listen(0, "127.0.0.1", () => console.log(server.address().port));`,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const host = nativeHost();
    if (host == null) throw new Error("no host");
    createFetch(host);
    try {
      const port = await new Promise<string>((resolve) => {
        child.stdout.once("data", (chunk: Buffer) => {
          resolve(chunk.toString("utf8").trim());
        });
      });
      const send = (path: string, isCredentialed: boolean): string => {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", `http://127.0.0.1:${port}${path}`, false);
        xhr.withCredentials = isCredentialed;
        xhr.send();
        return xhr.responseText;
      };
      expect([
        send("/set?name=p", true),
        send("/echo", false),
        send("/echo", true),
      ]).toEqual(["set", "-", "p=1"]);
    } finally {
      child.kill();
    }
  });

  it("validates constructor arguments", () => {
    expect(() => new Worker("http://[")).toThrow(
      "Failed to construct 'Worker': The URL 'http://[' is invalid.",
    );
    expect(
      () => new Worker(fixture("echo.js"), { type: "shared" as "module" }),
    ).toThrow(
      "The provided value 'shared' is not a valid enum value of type WorkerType.",
    );
  });
});

type Note = { id: number; title: string; tag: string };

function storage(): Worker {
  return new Worker(new URL("fixtures/workers/storage.ts", import.meta.url), {
    type: "module",
  });
}

async function ask(
  worker: Worker,
  op: string,
  value?: unknown,
): Promise<unknown> {
  worker.postMessage({ op, value });
  const answer = await reply<{ result?: unknown; error?: string }>(worker);
  if (answer.error != null) throw new Error(answer.error);
  return answer.result;
}

async function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result));
    request.addEventListener("error", () =>
      reject(request.error ?? new Error("failed")),
    );
  });
}

async function open(): Promise<IDBDatabase> {
  const request = indexedDB.open("shared", 1);
  request.onupgradeneeded = () => {
    request.result
      .createObjectStore("notes", { keyPath: "id" })
      .createIndex("by_tag", "tag");
  };
  return done(request);
}

async function notes(): Promise<Array<Note>> {
  const db = await open();
  const all = await done(db.transaction("notes").objectStore("notes").getAll());
  db.close();
  return all as Array<Note>;
}

describe("storage in workers", () => {
  it("throws the same IndexedDB errors in a worker as on the page", async () => {
    const probe = errorProbes.indexedDBErrors;
    if (probe == null) throw new Error("no IndexedDB error probe");
    const page = await probe(globalThis);
    const worker = storage();
    expect(await ask(worker, "errors")).toEqual(page);
    worker.terminate();
  });

  it("fails a request the host finished once the worker aborts its transaction", async () => {
    const worker = storage();
    expect(await ask(worker, "late")).toEqual({
      events: [
        "error AbortError: The transaction was aborted, so the request cannot be fulfilled.",
        "abort",
      ],
      count: 0,
    });
    worker.terminate();
  });

  it("lets a worker write records that the page reads", async () => {
    const worker = storage();
    expect(
      await ask(worker, "write", [
        { id: 1, title: "Buy film", tag: "film" },
        { id: 2, title: "Call Ada", tag: "call" },
      ]),
    ).toBe(2);
    const written = await notes();
    expect(written.map((note) => note.title)).toEqual(["Buy film", "Call Ada"]);
    expect(await ask(worker, "databases")).toEqual([
      { name: "shared", version: 1 },
    ]);
    worker.terminate();
  });

  it("lets the page write records that a worker reads", async () => {
    const db = await open();
    const transaction = db.transaction("notes", "readwrite");
    const store = transaction.objectStore("notes");
    store.put({ id: 1, title: "Load film", tag: "film" });
    store.put({ id: 2, title: "Develop prints", tag: "film" });
    store.put({ id: 3, title: "Frame one", tag: "wall" });
    await new Promise((resolve) => {
      transaction.oncomplete = resolve;
    });
    db.close();
    const worker = storage();
    const { titles, tagged } = (await ask(worker, "read")) as {
      titles: Array<string>;
      tagged: Array<Note>;
    };
    expect(titles).toEqual(["Load film", "Develop prints", "Frame one"]);
    expect(tagged.map((note) => note.id)).toEqual([1, 2]);
    worker.terminate();
  });

  it("follows the page's rules for request errors and inactive transactions", async () => {
    const worker = storage();
    await ask(worker, "write", [{ id: 1, title: "Original", tag: "a" }]);
    expect(await ask(worker, "conflict")).toEqual({
      outcome: "ConstraintError",
      aborted: "ConstraintError",
      rejected: ["NotFoundError", "TransactionInactiveError", "ReadOnlyError"],
    });
    const kept = await notes();
    expect(kept.map((note) => note.title)).toEqual([
      "Original",
      "After the conflict",
    ]);
    worker.terminate();
  });

  it("closes a worker's connection when the page upgrades, and deletes from the worker", async () => {
    const worker = storage();
    expect(await ask(worker, "keep")).toBe(1);
    const closed = reply<{ result: string }>(worker);
    const request = indexedDB.open("shared", 2);
    const db = await done(request);
    expect(db.version).toBe(2);
    expect(await closed).toEqual({ result: "closed for version 2" });
    db.close();
    expect(await ask(worker, "remove")).toEqual([]);
    worker.terminate();
  });

  it("shares the Cache API between the page and a worker", async () => {
    const worker = storage();
    expect(await ask(worker, "cache", "from the worker")).toEqual({
      names: ["notes"],
      text: "from the worker",
      type: "text/plain",
    });
    const cache = await caches.open("notes");
    const response = await cache.match("https://example.com/note");
    expect(await response?.text()).toBe("from the worker");
    await cache.put(
      "https://example.com/note",
      new Response("from the page", {
        headers: { "content-type": "text/plain" },
      }),
    );
    expect(await ask(worker, "cache")).toMatchObject({ text: "from the page" });
    worker.terminate();
  });
});
