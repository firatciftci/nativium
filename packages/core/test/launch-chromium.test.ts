import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { afterAll, expect, it } from "vitest";
import { launch } from "@nativium/core/headless";
import { sharedChromium } from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.ts";

const WORKER = `self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.pathname !== "/share") return;
  event.respondWith((async () => {
    const type = event.request.headers.get("content-type") ?? "";
    const data = await event.request.formData();
    const fields = [];
    for (const [name, value] of data)
      fields.push(typeof value === "string" ? name + "=" + value : name + ":" + value.name + ":" + value.type + ":" + (await value.text()));
    const kind = type.startsWith("multipart/form-data") ? "multipart" : type;
    return Response.redirect("/received?" + new URLSearchParams({ kind, fields: fields.join("|") }), 303);
  })());
});
`;

const server = createServer((request, response) => {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  if (pathname === "/sw.js") {
    response.writeHead(200, { "content-type": "text/javascript" });
    response.end(WORKER);
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  response.end("<!doctype html><title>t</title>");
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const browser = await sharedChromium({ channel: "chromium" });

afterAll(async () => {
  server.close();
  await browser.close();
});

async function shape(): Promise<unknown> {
  const out: Array<unknown> = [];
  const attempt = (run: () => unknown): unknown => {
    try {
      return ["ok", String(run())];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const scope = globalThis as unknown as Record<string, unknown>;
  const queue = scope.launchQueue as { setConsumer: (value?: unknown) => void };
  const Queue = scope.LaunchQueue as new () => unknown;
  const Params = scope.LaunchParams as new () => unknown;
  const own = Object.getOwnPropertyDescriptor(globalThis, "launchQueue");
  out.push([
    typeof own?.get,
    typeof own?.set,
    own?.enumerable,
    own?.configurable,
    Object.prototype.toString.call(queue),
    queue === scope.launchQueue,
    queue instanceof Queue,
  ]);
  out.push(Object.getOwnPropertyNames(Queue.prototype).sort());
  out.push(
    Object.entries(Object.getOwnPropertyDescriptors(Params.prototype))
      .map(([key, descriptor]) => [
        key,
        typeof descriptor.get,
        descriptor.enumerable,
      ])
      .sort(),
  );
  out.push(
    (Queue.prototype as { setConsumer: { length: number } }).setConsumer.length,
  );
  out.push(attempt(() => new Queue()));
  out.push(attempt(() => new Params()));
  out.push(attempt(() => queue.setConsumer()));
  out.push(attempt(() => queue.setConsumer(1)));
  out.push(attempt(() => queue.setConsumer({})));
  out.push(
    attempt(() => {
      (
        Queue.prototype as { setConsumer: (consumer: unknown) => void }
      ).setConsumer.call({}, () => {});
    }),
  );
  out.push(attempt(() => queue.setConsumer(() => {})));
  return out;
}

it("has launchQueue, LaunchQueue, and LaunchParams in Chromium's shape", async () => {
  const page = await browser.newPage();
  await page.goto(`${origin}/`);
  const expected = await page.evaluate(shape);
  await page.close();
  const app = launch(Counter, { url: `${origin}/` });
  try {
    expect(await shape()).toEqual(expected);
  } finally {
    await app.destroy();
  }
});

type Consumed = { targetURL: string | null; files: Array<FileSystemHandle> };

function consumer(): { launches: Array<Consumed> } {
  const seen: { launches: Array<Consumed> } = { launches: [] };
  const queue = Reflect.get(globalThis, "launchQueue") as {
    setConsumer: (consumer: (params: Consumed) => void) => void;
  };
  queue.setConsumer((params) => {
    seen.launches.push(params);
  });
  return seen;
}

it("hands opened files to the launch consumer as file handles", async () => {
  const app = launch(Counter, { url: `${origin}/` });
  try {
    const notes = app.launches.file("notes.md", "text/markdown", "# Hi");
    const plan = app.launches.file("plan.txt", "text/plain", "plan");
    app.launches.focus(
      app.launches.record(`${origin}/open`, { files: [notes, plan] }),
    );
    app.launches.focus(app.launches.record(`${origin}/later`));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const seen = consumer();
    expect(seen.launches.map((params) => params.targetURL)).toEqual([
      `${origin}/open`,
      `${origin}/later`,
    ]);
    const [opened] = seen.launches;
    expect(Object.isFrozen(opened?.files)).toBe(true);
    expect(opened?.files.map((file) => [file.kind, file.name])).toEqual([
      ["file", "notes.md"],
      ["file", "plan.txt"],
    ]);
    const first = opened?.files[0] as FileSystemFileHandle;
    expect(first instanceof FileSystemFileHandle).toBe(true);
    const contents = await first.getFile();
    expect(await contents.text()).toBe("# Hi");
    app.launches.focus(app.launches.record(`${origin}/third`));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen.launches.at(-1)?.targetURL).toBe(`${origin}/third`);
  } finally {
    await app.destroy();
  }
});

it("hands a GET share that reaches the open page to the launch consumer", async () => {
  const app = launch(Counter, { url: `${origin}/` });
  try {
    const seen = consumer();
    app.launches.focus(
      app.launches.record(`${origin}/share?t=A+B`, {
        share: {
          title: "A B",
          target: {
            action: `${origin}/share`,
            method: "GET",
            enctype: "application/x-www-form-urlencoded",
            params: { title: "t" },
            files: [],
          },
        },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen.launches.map((params) => params.targetURL)).toEqual([
      `${origin}/share?t=A+B`,
    ]);
    expect(location.href).toBe(`${origin}/`);
  } finally {
    await app.destroy();
  }
});

async function unregister(): Promise<void> {
  const registration = await navigator.serviceWorker.ready;
  await registration.unregister();
}

async function controlled(): Promise<void> {
  await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  await new Promise<void>((resolve) => {
    if (navigator.serviceWorker.controller != null) resolve();
    else
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        resolve();
      });
  });
}

async function arrival(): Promise<URLSearchParams> {
  const started = Date.now();
  while (!location.pathname.includes("received") && Date.now() - started < 5000)
    await new Promise((resolve) => setTimeout(resolve, 20));
  return new URLSearchParams(location.search);
}

it("posts a shared text and files to the share target's service worker, as Chrome on Android does", async () => {
  const app = launch(Counter, { url: `${origin}/` });
  try {
    await controlled();
    const photo = app.launches.file("cat.png", "image/png", "PNG");
    const memo = app.launches.file("memo.txt", "text/plain", "memo");
    const skipped = app.launches.file("song.mp3", "audio/mpeg", "ID3");
    app.launches.focus(
      app.launches.record(`${origin}/share`, {
        files: [photo, memo, skipped],
        share: {
          title: "Trip",
          text: "",
          target: {
            action: `${origin}/share`,
            method: "POST",
            enctype: "multipart/form-data",
            params: { title: "name", text: "description" },
            files: [{ name: "images", accept: ["image/*", ".heic"] }],
          },
        },
      }),
    );
    const received = await arrival();
    expect(received.get("kind")).toBe("multipart");
    expect(received.get("fields")?.split("|")).toEqual([
      "name=Trip",
      "images:cat.png:image/png:PNG",
      "description=memo",
    ]);
    await unregister();
  } finally {
    await app.destroy();
  }
});

it("sends a shared text as a file when the target takes only files", async () => {
  const app = launch(Counter, { url: `${origin}/` });
  try {
    await controlled();
    app.launches.focus(
      app.launches.record(`${origin}/share`, {
        share: {
          text: "hello",
          target: {
            action: `${origin}/share`,
            method: "POST",
            enctype: "multipart/form-data",
            params: {},
            files: [{ name: "docs", accept: ["text/plain"] }],
          },
        },
      }),
    );
    const received = await arrival();
    expect(received.get("fields")).toBe("docs:shared.txt:text/plain:hello");
    await unregister();
  } finally {
    await app.destroy();
  }
});

it("posts a urlencoded share without files", async () => {
  const app = launch(Counter, { url: `${origin}/` });
  try {
    await controlled();
    app.launches.focus(
      app.launches.record(`${origin}/share`, {
        share: {
          title: "A & B",
          text: "https://example.com/x y",
          target: {
            action: `${origin}/share`,
            method: "POST",
            enctype: "application/x-www-form-urlencoded",
            params: { title: "t", text: "x", url: "u" },
            files: [],
          },
        },
      }),
    );
    const received = await arrival();
    expect(received.get("kind")).toBe(
      "application/x-www-form-urlencoded;charset=UTF-8",
    );
    expect(received.get("fields")).toBe("t=A & B|x=https://example.com/x y");
    await unregister();
  } finally {
    await app.destroy();
  }
});

async function redirects(): Promise<unknown> {
  await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  await new Promise<void>((resolve) => {
    if (navigator.serviceWorker.controller != null) resolve();
    else
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        resolve();
      });
  });
  const out: Array<unknown> = [];
  for (const redirect of ["follow", "manual", "error"] as const) {
    try {
      const response = await fetch("/share", {
        method: "POST",
        body: new URLSearchParams({ a: "b" }),
        redirect,
      });
      out.push([
        redirect,
        response.status,
        response.type,
        response.redirected,
        new URL(response.url).pathname,
      ]);
    } catch (error) {
      out.push([redirect, (error as Error).name, (error as Error).message]);
    }
  }
  const registration = await navigator.serviceWorker.ready;
  await registration.unregister();
  return out;
}

it("follows a redirect that a service worker answers with, as Chromium does", async () => {
  const page = await browser.newPage();
  await page.goto(`${origin}/`);
  const expected = await page.evaluate(redirects);
  await page.close();
  const app = launch(Counter, { url: `${origin}/` });
  try {
    expect(await redirects()).toEqual(expected);
  } finally {
    await app.destroy();
  }
});
