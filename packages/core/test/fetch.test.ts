import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReadableStream, TransformStream } from "web-streams-polyfill";
import type { Host } from "#host";
import { connection } from "#connection";
import { AbortController } from "#web/events";
import {
  clientPolicy,
  createFetch,
  Headers,
  Request,
  Response,
} from "#web/fetch";
import { Blob, File, FormData } from "#web/form-data";
import { FORM_DATA, FORM_ENTRIES } from "#web/form-symbols";
import { TextDecoderStream } from "#web/streams";

type Sent = {
  id: number;
  method: string;
  url: string;
  headers: Array<[string, string]>;
  body: string | null;
};

function transport() {
  const sent: Array<Sent> = [];
  const canceled: Array<number> = [];
  const native: Host = {
    apply: () => {},
    baseURL: "http://localhost:5173/",
    request: (id, method, url, headers, body) => {
      sent.push({
        id,
        method,
        url,
        headers,
        body: body == null ? null : new TextDecoder().decode(body),
      });
    },
    cancelRequest: (id) => {
      canceled.push(id);
    },
  };
  const fetch = createFetch(native);
  const respond = (
    id: number,
    status: number,
    url: string,
    headers: Array<[string, string]> = [],
  ): void => {
    native.responded?.(id, status, status === 200 ? "OK" : "", url, headers);
  };
  const receive = (id: number, chunk: string | Uint8Array): void => {
    const bytes =
      typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
    native.received?.(id, new Uint8Array(bytes).buffer);
  };
  const complete = (id: number, error: string | null = null): void => {
    native.completed?.(id, error);
  };
  return { fetch, sent, canceled, respond, receive, complete };
}

beforeEach(() => {
  vi.stubGlobal("location", { href: "http://localhost:5173/feed/" });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("sends resolved requests with the navigator user agent and streams the response body", async () => {
  const { fetch, sent, respond, receive, complete } = transport();
  const pending = fetch("api/posts.json", {
    method: "post",
    headers: { "X-Token": " abc " },
    body: JSON.stringify({ page: 1 }),
  });
  expect(sent).toEqual([
    {
      id: 1,
      method: "POST",
      url: "http://localhost:5173/feed/api/posts.json",
      headers: [
        ["content-type", "text/plain;charset=UTF-8"],
        ["origin", "http://localhost:5173"],
        ["referer", "http://localhost:5173/feed/"],
        ["user-agent", navigator.userAgent],
        ["x-token", "abc"],
      ],
      body: '{"page":1}',
    },
  ]);

  respond(1, 200, "http://localhost:5173/feed/api/posts.json", [
    ["content-type", "application/json"],
  ]);
  const response = await pending;
  expect(response.ok).toBe(true);
  expect(response.redirected).toBe(false);
  expect(response.headers.get("Content-Type")).toBe("application/json");
  const copy = response.clone();
  receive(1, '{"posts":');
  receive(1, "[1,2]}");
  complete(1);
  expect(await response.json()).toEqual({ posts: [1, 2] });
  expect(await copy.text()).toBe('{"posts":[1,2]}');
  await expect(response.text()).rejects.toThrow(TypeError);
});

it("marks redirects and keeps error statuses as responses", async () => {
  const { fetch, sent, canceled, respond, complete } = transport();
  const pending = fetch("/old");
  respond(1, 302, "http://localhost:5173/old", [["location", "/new"]]);
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  expect(canceled).toEqual([1]);
  respond(2, 404, "http://localhost:5173/new");
  complete(2);
  const response = await pending;
  expect(response.ok).toBe(false);
  expect(response.status).toBe(404);
  expect(response.redirected).toBe(true);
  expect(response.url).toBe("http://localhost:5173/new");
});

it("rejects with a TypeError when the network fails", async () => {
  const { fetch, respond, complete } = transport();
  const before = fetch("/a");
  complete(1, "offline");
  await expect(before).rejects.toThrow(TypeError);

  const during = fetch("/b");
  respond(2, 200, "http://localhost:5173/b");
  const response = await during;
  complete(2, "reset");
  await expect(response.text()).rejects.toThrow("network error");
});

it("aborts before and after the response arrives", async () => {
  const { fetch, sent, canceled, respond, complete } = transport();
  const early = new AbortController();
  early.abort();
  await expect(fetch("/x", { signal: early.signal })).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(sent).toHaveLength(0);

  const controller = new AbortController();
  const pending = fetch("/y", { signal: controller.signal });
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(canceled).toEqual([1]);

  const late = new AbortController();
  const streaming = fetch("/z", { signal: late.signal });
  respond(2, 200, "http://localhost:5173/z");
  const response = await streaming;
  late.abort(new Error("stop"));
  complete(2);
  await expect(response.text()).rejects.toThrow("stop");
  expect(canceled).toEqual([1, 2]);
});

it("follows the Fetch rules for headers, requests, and responses", async () => {
  const headers = new Headers([
    ["Accept", "a"],
    ["accept", "b"],
    ["Set-Cookie", "one=1"],
    ["Set-Cookie", "two=2"],
  ]);
  expect(headers.get("ACCEPT")).toBe("a, b");
  expect(headers.getSetCookie()).toEqual(["one=1", "two=2"]);
  expect([...headers.keys()]).toEqual(["accept", "set-cookie", "set-cookie"]);

  const getWithBody = { body: "nope" };
  expect(() => new Request("/x", getWithBody)).toThrow(TypeError);
  const form = new Request("/x", {
    method: "PUT",
    body: new URLSearchParams({ q: "a b" }),
  });
  expect(form.headers.get("content-type")).toBe(
    "application/x-www-form-urlencoded;charset=UTF-8",
  );
  expect(await form.text()).toBe("q=a+b");

  const json = Response.json({ a: 1 }, { status: 201 });
  expect(json.status).toBe(201);
  expect(await json.json()).toEqual({ a: 1 });
  expect(Response.redirect("/next").headers.get("location")).toBe(
    "http://localhost:5173/next",
  );
  expect(Response.error().type).toBe("error");
});

type ReadResult<T> = { done: boolean; value?: T | undefined };
type Readable<T> = { getReader: () => { read: () => Promise<ReadResult<T>> } };

async function collect<T>(stream: Readable<T>): Promise<Array<T>> {
  const reader = stream.getReader();
  const out: Array<T> = [];
  for (let next = await reader.read(); !next.done; next = await reader.read())
    if (next.value !== undefined) out.push(next.value);
  return out;
}

async function readText(reader: {
  read: () => Promise<ReadResult<Uint8Array>>;
}): Promise<string> {
  const { value } = await reader.read();
  return new TextDecoder().decode(value);
}

function uploadStream(): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("up"));
      controller.enqueue(new TextEncoder().encode("load"));
      controller.close();
    },
  });
}

it("streams body chunks to a reader as they arrive", async () => {
  const { fetch, respond, receive, complete } = transport();
  const pending = fetch("/data");
  respond(1, 200, "http://localhost:5173/data");
  const response = await pending;
  expect(response.body).toBeInstanceOf(ReadableStream);
  const reader = response.body!.getReader();
  receive(1, "one");
  expect(await readText(reader)).toBe("one");
  expect(response.bodyUsed).toBe(true);
  receive(1, "two");
  receive(1, "three");
  expect(await readText(reader)).toBe("two");
  expect(await readText(reader)).toBe("three");
  complete(1);
  expect(await reader.read()).toEqual({ done: true, value: undefined });
  await expect(response.text()).rejects.toThrow(TypeError);
});

it("decodes NDJSON split across chunks like the platform", async () => {
  const { fetch, respond, receive, complete } = transport();
  const pending = fetch("/__data.json");
  respond(1, 200, "http://localhost:5173/__data.json");
  const response = await pending;
  const bytes = new TextEncoder().encode(
    '{"type":"data","name":"ç😀"}\n{"type":"chunk","id":1}\n',
  );
  const cuts = [0, 7, 24, 25, 27, 40, bytes.length];
  const chunks = cuts
    .slice(1)
    .map((end, index) => bytes.slice(cuts[index], end));
  const decoded = collect<string>(
    response.body!.pipeThrough(new TextDecoderStream()),
  );
  for (const chunk of chunks) receive(1, chunk);
  complete(1);
  const text = await decoded;

  const platform = new globalThis.Response(
    new globalThis.ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
  );
  expect(text).toEqual(
    await collect<string>(
      platform.body!.pipeThrough(new globalThis.TextDecoderStream()),
    ),
  );
  expect(
    text
      .join("")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as unknown),
  ).toEqual([
    { type: "data", name: "ç😀" },
    { type: "chunk", id: 1 },
  ]);
});

it("decodes multi-byte UTF-8 split across chunks", async () => {
  const { fetch, respond, receive, complete } = transport();
  const pending = fetch("/text");
  respond(1, 200, "http://localhost:5173/text");
  const response = await pending;
  const bytes = new TextEncoder().encode("ağ😀z");
  for (const byte of bytes) receive(1, new Uint8Array([byte]));
  complete(1);
  expect(await response.text()).toBe("ağ😀z");
});

it("errors the body stream when the network fails mid-stream", async () => {
  const { fetch, respond, receive, complete } = transport();
  const pending = fetch("/flaky");
  respond(1, 200, "http://localhost:5173/flaky");
  const response = await pending;
  const reader = response.body!.getReader();
  receive(1, "partial");
  expect(await readText(reader)).toBe("partial");
  complete(1, "reset");
  const failure = reader.read();
  await expect(failure).rejects.toThrow(TypeError);
  await expect(failure).rejects.toThrow("network error");
});

it("cancels the request when the body stream is canceled", async () => {
  const { fetch, canceled, respond, receive } = transport();
  const pending = fetch("/long");
  respond(1, 200, "http://localhost:5173/long");
  const response = await pending;
  await response.body!.cancel();
  expect(canceled).toEqual([1]);
  receive(1, "late");
  expect(response.bodyUsed).toBe(true);
});

it("refuses to read a body twice", async () => {
  const response = new Response("once");
  expect(response.bodyUsed).toBe(false);
  expect(await response.text()).toBe("once");
  expect(response.bodyUsed).toBe(true);
  await expect(response.text()).rejects.toThrow(TypeError);
  expect(() => response.clone()).toThrow(TypeError);

  const locked = new Response("locked");
  locked.body!.getReader();
  await expect(locked.arrayBuffer()).rejects.toThrow(TypeError);

  const empty = new Response(null);
  expect(empty.body).toBeNull();
  expect(await empty.text()).toBe("");
  expect(await empty.text()).toBe("");
});

it("exposes bodies of constructed responses like the platform", async () => {
  const bodies = [
    [() => "héllo", () => "héllo"],
    [
      () => new Uint8Array([104, 105]).buffer,
      () => new Uint8Array([104, 105]).buffer,
    ],
    [
      () => new Uint8Array([0, 104, 105, 0]).subarray(1, 3),
      () => new Uint8Array([0, 104, 105, 0]).subarray(1, 3),
    ],
    [
      () => new URLSearchParams({ q: "a b", r: "é" }),
      () => new URLSearchParams({ q: "a b", r: "é" }),
    ],
    [
      () => new Blob(["blob ", "body"], { type: "Text/Plain" }),
      () => new globalThis.Blob(["blob ", "body"], { type: "Text/Plain" }),
    ],
  ] as const;
  for (const [ours, platform] of bodies) {
    const response = new Response(ours());
    const expected = new globalThis.Response(platform());
    expect(response.body).toBeInstanceOf(ReadableStream);
    expect(response.headers.get("content-type")).toBe(
      expected.headers.get("content-type"),
    );
    expect(await response.text()).toBe(await expected.text());
  }

  const streamed = new Response(uploadStream());
  expect(streamed.headers.get("content-type")).toBeNull();
  const copy = streamed.clone();
  expect(await streamed.text()).toBe("upload");
  const blob = await copy.blob();
  expect(await blob.text()).toBe("upload");
  const noContent = { status: 204 };
  expect(() => new Response("x", noContent)).toThrow(TypeError);
});

it("accepts stream request bodies only with half duplex", async () => {
  const { fetch, sent } = transport();
  expect(
    () => new Request("/upload", { method: "POST", body: uploadStream() }),
  ).toThrow(TypeError);
  void fetch("/upload", {
    method: "POST",
    body: uploadStream(),
    duplex: "half",
  });
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]?.body).toBe("upload");
});

it("streams a request body to a host that takes uploads, chunk by chunk", async () => {
  const calls: Array<{ member: string; args: Array<unknown> }> = [];
  const native: Host = {
    apply: () => {},
    baseURL: "http://localhost:5173/",
    request: () => {
      throw new Error("a streamed body goes through the uploads module");
    },
    natives: {
      bind: () => false,
      call: (name, member, args) => {
        if (name === "sn.uploads") calls.push({ member, args });
      },
      get: () => {},
      set: () => {},
      observe: () => {},
      construct: () => ({}),
    },
  };
  connection.host = native;
  const fetch = createFetch(native);
  const encoder = new TextEncoder();
  const chunks = new TransformStream<string, Uint8Array>({
    transform: (chunk, controller) => {
      controller.enqueue(encoder.encode(chunk));
    },
  });
  const body = chunks.readable;
  const writer = chunks.writable.getWriter();
  const pending = fetch("/upload", { method: "POST", body, duplex: "half" });
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]?.member).toBe("start");
  expect(calls[0]?.args.slice(0, 3)).toEqual([
    1,
    "POST",
    "http://localhost:5173/upload",
  ]);
  void writer.write("one ");
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  void writer.write("two");
  void writer.close();
  await vi.waitFor(() => expect(calls).toHaveLength(4));
  expect(
    calls
      .slice(1)
      .map(({ member, args }) => [
        member,
        args[1] instanceof ArrayBuffer
          ? new TextDecoder().decode(args[1])
          : null,
      ]),
  ).toEqual([
    ["write", "one "],
    ["write", "two"],
    ["end", null],
  ]);
  native.responded?.(1, 201, "Created", "http://localhost:5173/upload", []);
  native.completed?.(1, null);
  const response = await pending;
  expect(response.status).toBe(201);
  connection.host = null;
});

type FileLike = {
  name: string;
  type: string;
  lastModified: number;
  text: () => Promise<string>;
};
type Value = string | FileLike;
type Snapshot = Array<
  [string, string | { name: string; type: string; text: string }]
>;

async function snapshot(entries: Iterable<[string, Value]>): Promise<Snapshot> {
  const out: Snapshot = [];
  for (const [name, value] of entries) {
    const text = typeof value === "string" ? value : await value.text();
    out.push([
      name,
      typeof value === "string"
        ? text
        : { name: value.name, type: value.type, text },
    ]);
  }
  return out;
}

async function parseMultipart(body: {
  arrayBuffer: () => Promise<ArrayBuffer>;
  headers: { get: (name: string) => string | null };
}): Promise<Snapshot> {
  const parsed = new globalThis.Response(await body.arrayBuffer(), {
    headers: { "content-type": body.headers.get("content-type") ?? "" },
  });
  return snapshot(await parsed.formData());
}

it("encodes FormData as multipart that the platform parses back", async () => {
  const form = new FormData();
  form.append("title", "line one\nline two\r\nthree\rfour");
  form.append('we"ird\nname', "é😀");
  form.append(
    "upload",
    new File(["file body"], 'a "b".txt', { type: "text/plain" }),
  );
  form.append("raw", new Blob([new Uint8Array([1, 2, 255])]));
  form.append("renamed", new Blob(["x"], { type: "image/png" }), "x.png");
  const { fetch, sent } = transport();
  void fetch("/submit", { method: "POST", body: form });
  expect(
    sent[0]?.headers.find(([name]) => name === "content-type")?.[1],
  ).toMatch(/^multipart\/form-data; boundary=----WebKitFormBoundary\w{16}$/);

  const platform = new globalThis.FormData();
  for (const [name, value] of form) {
    if (typeof value === "string") platform.append(name, value);
    else
      platform.append(
        name,
        new globalThis.File([await value.arrayBuffer()], value.name, {
          type: value.type,
        }),
      );
  }
  expect(
    await parseMultipart(
      new Request("/submit", { method: "POST", body: form }),
    ),
  ).toEqual(
    await parseMultipart(
      new globalThis.Request("http://localhost/", {
        method: "POST",
        body: platform,
      }),
    ),
  );
  const custom = new Request("/submit", {
    method: "POST",
    body: form,
    headers: { "content-type": "multipart/form-data; boundary=mine" },
  });
  expect(custom.headers.get("content-type")).toBe(
    "multipart/form-data; boundary=mine",
  );
});

type Part<B> = string | Uint8Array<ArrayBuffer> | ArrayBuffer | B;
type BlobLike = {
  size: number;
  type: string;
  slice: (start?: number, end?: number, type?: string) => BlobLike;
  text: () => Promise<string>;
  bytes: () => Promise<Uint8Array>;
  arrayBuffer: () => Promise<ArrayBuffer>;
  stream: () => Readable<Uint8Array>;
};
type Kit<B extends BlobLike, F extends B & FileLike> = {
  blob: (parts: Array<Part<B>>, type?: string) => B;
  file: (
    parts: Array<Part<B>>,
    name: string,
    type: string,
    modified: number,
  ) => F;
  form: () => {
    append(name: string, value: string | B, filename?: string): void;
    set(name: string, value: string): void;
    get(name: string): Value | null;
    getAll(name: string): Array<Value>;
    has(name: string): boolean;
    delete(name: string): void;
    keys(): Iterable<string>;
    entries(): Iterable<[string, Value]>;
    forEach(callback: (value: Value, name: string) => void): void;
  };
};

const ours: Kit<Blob, File> = {
  blob: (parts, type) => new Blob(parts, type == null ? {} : { type }),
  file: (parts, name, type, lastModified) =>
    new File(parts, name, { type, lastModified }),
  form: () => new FormData(),
};

const node: Kit<globalThis.Blob, globalThis.File> = {
  blob: (parts, type) =>
    new globalThis.Blob(parts, type == null ? {} : { type }),
  file: (parts, name, type, lastModified) =>
    new globalThis.File(parts, name, { type, lastModified }),
  form: () => new globalThis.FormData(),
};

async function formSemantics<B extends BlobLike, F extends B & FileLike>(
  kit: Kit<B, F>,
): Promise<Array<unknown>> {
  const form = kit.form();
  form.append("a", "1");
  form.append("b", kit.blob(["blob"], "text/plain"));
  form.append("a", "2");
  form.append("c", kit.file(["file"], "c.txt", "text/csv", 7), "renamed.txt");
  form.append("d", kit.blob(["named"]), "d.bin");
  const renamed = form.get("c");
  const before = [
    form.get("a"),
    form.getAll("a"),
    form.has("b"),
    form.get("missing"),
    typeof renamed === "string" ? renamed : renamed?.lastModified,
  ];
  form.set("a", "3");
  form.set("e", "new");
  const keys = [...form.keys()];
  form.delete("b");
  const seen: Array<string> = [];
  form.forEach((_value, name) => {
    seen.push(name);
  });
  let error = "accepted";
  try {
    form.append("x", "y", "z");
  } catch (error_) {
    error = error_ instanceof TypeError ? "TypeError" : "other";
  }
  return [
    ...before,
    keys,
    seen,
    Object.prototype.toString.call(form),
    await snapshot(form.entries()),
    error,
  ];
}

async function blobSemantics<B extends BlobLike, F extends B & FileLike>(
  kit: Kit<B, F>,
): Promise<Array<unknown>> {
  const blob = kit.blob(
    ["hé", new Uint8Array([33, 34]), new Uint8Array([1, 2]).buffer],
    "Text/Plain",
  );
  const nested = kit.blob([blob, "!"], "bad\u{1}type");
  const file = kit.file([nested], "n.txt", "a/b", 42);
  const bytes = await blob.bytes();
  const streamed = await collect<Uint8Array>(blob.stream());
  const tail = await blob.slice(3).arrayBuffer();
  return [
    blob.size,
    blob.type,
    nested.type,
    nested.size,
    [...bytes],
    await blob.slice(1, -1).text(),
    blob.slice(-2, undefined, "X/Y").type,
    blob.slice(-2).size,
    [...new Uint8Array(tail)],
    file.name,
    file.lastModified,
    file.type,
    file.size,
    Object.prototype.toString.call(blob),
    Object.prototype.toString.call(file),
    streamed.flatMap((chunk) => [...chunk]),
  ];
}

it("follows the platform's FormData semantics", async () => {
  expect(await formSemantics(ours)).toEqual(await formSemantics(node));

  const entries: Array<[string, string | File]> = [
    ["q", "search"],
    ["f", new File(["x"], "x.txt")],
  ];
  const submitter = {};
  const fromForm = new FormData(
    {
      [FORM_ENTRIES]: (by: unknown) => (by === submitter ? entries : []),
      [FORM_DATA]: () => {},
    },
    submitter,
  );
  expect([...fromForm.keys()]).toEqual(["q", "f"]);
  expect(() => new FormData(null)).toThrow(TypeError);
  expect(() => new FormData({})).toThrow(TypeError);
});

it("follows the platform's Blob and File semantics", async () => {
  expect(await blobSemantics(ours)).toEqual(await blobSemantics(node));
});

it("drops the referrer on a downgrade and falls back to the client's policy", async () => {
  vi.stubGlobal("location", { href: "https://app.test/page?q#top" });
  const { fetch, sent } = transport();
  void fetch("http://plain.test/a", { mode: "no-cors" });
  void fetch("https://secure.test/b", { mode: "no-cors" });
  void fetch("http://plain.test/c", {
    mode: "no-cors",
    referrerPolicy: "unsafe-url",
  });
  clientPolicy.read = () => "origin";
  void fetch("https://app.test/d");
  clientPolicy.read = () => "";
  await vi.waitFor(() => {
    expect(sent).toHaveLength(4);
  });
  expect(
    sent.map(({ headers }) => new Headers(headers).get("referer")),
  ).toEqual([
    null,
    "https://app.test/",
    "https://app.test/page?q",
    "https://app.test/",
  ]);
});
