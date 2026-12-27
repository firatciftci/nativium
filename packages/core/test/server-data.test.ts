import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { afterAll, expect, it, vi } from "vitest";
import { nativeHost } from "#renderer";
import { engine } from "#web/load";
import { launch } from "@nativium/core/headless";
import { serverData } from "@nativium/core/integration";
import Counter from "./fixtures/Counter.ts";

type Answer = {
  status?: number;
  type?: string;
  body?: string;
  location?: string;
  headers?: Record<string, string>;
  after?: Promise<void>;
  isLost?: boolean;
};
type Stored = { headers: Array<[string, string]>; body: string };
type Screen = {
  refreshes: number;
  body: string;
  storeReads: number;
  until?: Promise<void>;
};
type Launched = {
  first: string;
  refreshes: number;
  stored: Array<string>;
  second: string;
};

const KEPT = "private, max-age=0, stale-while-revalidate=600";
const answers = new Map<string, Answer>();
const received: Array<string> = [];
const servers = Array.from({ length: 2 }, () =>
  createServer((request, response) => {
    const { host = "", origin } = request.headers;
    const answer = answers.get(host + (request.url ?? "/")) ?? { status: 404 };
    const { status = 200, type, body = "", location, headers = {} } = answer;
    received.push(request.url ?? "/");
    if (type != null) response.setHeader("content-type", type);
    if (location != null) response.setHeader("location", location);
    if (origin != null) response.setHeader("access-control-allow-origin", "*");
    response.setHeader("cache-control", KEPT);
    for (const [name, value] of Object.entries(headers))
      response.setHeader(name, value);
    void (async () => {
      await answer.after;
      if (answer.isLost === true) {
        response.destroy();
        return;
      }
      response.writeHead(status);
      response.end(body);
    })();
  }),
);
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
const [own = "", other = ""] = servers.map(
  (server) => `127.0.0.1:${(server.address() as AddressInfo).port}`,
);

afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

const JSON_TYPE = "application/json; charset=utf-8";
const REFUSED: Record<string, Answer> = {
  "another origin's answer": { status: 302, location: `http://${other}/data` },
  "a sign-in page": { type: "text/html", body: "<h1>Sign in</h1>" },
  "a redirect to a sign-in page": { status: 302, location: "/sign-in" },
  "an error": { status: 500, type: JSON_TYPE, body: '"broken"' },
};

const BUNDLED = {
  id: "1",
  responses: {
    "/data": {
      status: 200,
      headers: [["content-type", "application/json"]],
      body: '"bundled"',
    },
  },
};

async function pause(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 100);
  });
}

async function withApp<T>(
  items: Map<string, string>,
  path: string,
  run: (screen: Screen, openWindow: () => typeof fetch) => Promise<T>,
): Promise<T> {
  const network = fetch;
  const app = launch(Counter, { url: `http://${own}/` });
  const host = nativeHost();
  const screen: Screen = { refreshes: 0, body: "", storeReads: 0 };
  let version = 0;
  if (host != null)
    host.cache = {
      load: () => {
        screen.storeReads += 1;
        return JSON.stringify(Object.fromEntries(items));
      },
      set: (key, value) => {
        version += 1;
        if (value == null) items.delete(key);
        else items.set(key, value);
      },
      swap: (key, from, to) => {
        if ((items.get(key) ?? null) !== from) return false;
        version += 1;
        if (to == null) items.delete(key);
        else items.set(key, to);
        return true;
      },
      clear: () => {
        items.clear();
      },
      version: () => version,
    };
  Reflect.set(globalThis, "__nativium_routes", BUNDLED);
  const base = fetch;
  const openWindow = (): typeof fetch => {
    Object.assign(globalThis, { fetch: base });
    serverData({
      match: ({ pathname }) => ["/kept", "/data", "/public"].includes(pathname),
      isForEveryone: ({ pathname }) => pathname === "/public",
      types: ["application/json"],
      headers: /^x-kept-/u,
      version: "1",
      refresh: async () => {
        screen.refreshes += 1;
        await screen.until;
        const response = await fetch(path);
        screen.body = await response.text();
      },
    });
    return fetch;
  };
  openWindow();
  try {
    return await run(screen, openWindow);
  } finally {
    Object.assign(globalThis, { fetch: network });
    Reflect.deleteProperty(globalThis, "__nativium_routes");
    await app.destroy();
  }
}

function stored(items: Map<string, string>): Array<Stored> {
  return Array.from(items.values(), (entry) => JSON.parse(entry) as Stored);
}

function storedEarlier(path: string, seconds: number): Map<string, string> {
  const entry = {
    version: "1",
    status: 200,
    headers: [
      ["cache-control", KEPT],
      ["content-type", JSON_TYPE],
    ],
    body: '"stored"',
    time: Date.now() - seconds * 1000,
  };
  return new Map([[path, JSON.stringify(entry)]]);
}

async function textOf(path: string, init?: RequestInit): Promise<string> {
  const response = await fetch(path, init);
  return response.text();
}

async function launchTwice(
  path: string,
  answer: Answer,
  isNewer = false,
  address = "/",
): Promise<Launched & { entries: Array<Stored> }> {
  answers.set(`${own}/data`, answer);
  answers.set(`${own}/kept`, answer);
  answers.set(`${other}/data`, { type: JSON_TYPE, body: '"foreign"' });
  answers.set(`${own}/moved`, { type: JSON_TYPE, body: '"moved"' });
  answers.set(`${own}/sign-in`, { type: "text/html", body: "Sign in" });
  const items = new Map<string, string>();
  const run = async (
    isRefreshed: boolean,
  ): Promise<{ shown: string; refreshes: number }> =>
    withApp(items, path, async (screen) => {
      const response = await fetch(path);
      history.replaceState(null, "", address);
      const shown = await response.text();
      if (isRefreshed)
        await vi.waitFor(() => {
          expect(screen.refreshes).toBeGreaterThan(0);
        }, 5000);
      await pause();
      return { shown, refreshes: screen.refreshes };
    });
  const { shown: first, refreshes } = await run(isNewer);
  const entries = stored(items);
  const { shown: second } = await run(false);
  const bodies = entries.map(({ body }) => body);
  return { first, refreshes, stored: bodies, second, entries };
}

it("shows the server's newer data at launch and keeps it for the next one", async () => {
  expect(
    await launchTwice("/data", { type: JSON_TYPE, body: '"new"' }, true),
  ).toMatchObject({
    first: '"bundled"',
    refreshes: 1,
    stored: ['"new"'],
    second: '"new"',
  });
  expect(
    await launchTwice("/data", { status: 302, location: "/moved" }, true),
  ).toMatchObject({
    first: '"bundled"',
    refreshes: 1,
    stored: ['"moved"'],
    second: '"moved"',
  });
});

for (const [name, answer] of Object.entries(REFUSED)) {
  it(`never shows ${name} at launch in place of the bundled data`, async () => {
    expect(await launchTwice("/data", answer)).toMatchObject({
      first: '"bundled"',
      refreshes: 0,
      stored: [],
      second: '"bundled"',
    });
  });

  it(`gives ${name} to the code that asked for it, and doesn't keep it`, async () => {
    const { first, stored } = await launchTwice("/kept", answer);
    expect(first).not.toBe("");
    expect(stored).toEqual([]);
  });
}

it.each([
  "public, max-age=600",
  "s-maxage=600, stale-while-revalidate",
  "public, max-age=0, must-revalidate",
  "private, max-age=600",
  "private, no-store, stale-while-revalidate=600",
  "private, s-maxage=60, stale-while-revalidate=600",
  "",
])(
  "shows newer data that came with cache-control '%s', and doesn't keep it",
  async (value) => {
    const answer = {
      type: JSON_TYPE,
      body: '"new"',
      headers: { "cache-control": value },
    };
    expect(await launchTwice("/data", answer, true)).toMatchObject({
      first: '"bundled"',
      refreshes: 1,
      stored: [],
      second: '"bundled"',
    });
    expect(await launchTwice("/kept", answer)).toMatchObject({ stored: [] });
  },
);

it("leaves what the app's own code asks for alone", async () => {
  const answer = { type: JSON_TYPE, body: '"new"' };
  answers.set(`${own}/own`, answer);
  expect(await launchTwice("/own", answer)).toMatchObject({
    first: '"new"',
    refreshes: 0,
    stored: [],
    second: '"new"',
  });
});

it("keeps only the headers that showing the answer again needs", async () => {
  const { entries } = await launchTwice("/kept", {
    type: JSON_TYPE,
    body: '"new"',
    headers: { "x-account": "ada", "x-kept-by": "the framework" },
  });
  expect(entries.map(({ headers }) => headers)).toEqual([
    [
      ["cache-control", KEPT],
      ["content-type", JSON_TYPE],
      ["x-kept-by", "the framework"],
    ],
  ]);
});

it.each(["/?tab=1#top", "/home"])(
  "shows the server's newer data after the page changes its address to %s",
  async (address) => {
    const answer = { type: JSON_TYPE, body: '"new"' };
    expect(await launchTwice("/data", answer, true, address)).toMatchObject({
      first: '"bundled"',
      refreshes: 1,
      stored: ['"new"'],
    });
  },
);

it.each([true, false])(
  "keeps a newer answer when the launch's own answer comes late (newer one first: %s)",
  async (isNewerFirst) => {
    const late = Promise.withResolvers<void>();
    const newer = Promise.withResolvers<void>();
    const items = storedEarlier("/data", 1);
    received.length = 0;
    answers.set(`${own}/data`, {
      type: JSON_TYPE,
      body: '"older"',
      after: late.promise,
    });
    await withApp(items, "/data", async (screen) => {
      expect(await textOf("/data")).toBe('"stored"');
      await vi.waitFor(() => {
        expect(received).toEqual(["/data"]);
      });
      const signedOut = {
        type: JSON_TYPE,
        body: '"newer"',
        headers: { "cache-control": "no-store" },
      };
      answers.set(`${own}/data`, { ...signedOut, after: newer.promise });
      const next = textOf("/data");
      await vi.waitFor(() => {
        expect(received).toHaveLength(2);
      });
      answers.set(`${own}/data`, signedOut);
      const [first, second] = isNewerFirst ? [newer, late] : [late, newer];
      first.resolve();
      await pause();
      second.resolve();
      expect(await next).toBe('"newer"');
      await vi.waitFor(() => {
        expect(screen.refreshes).toBe(1);
      });
      await pause();
      expect(screen).toMatchObject({ refreshes: 1, body: '"newer"' });
      expect(stored(items)).toEqual([]);
    });
  },
);

it("keeps the answer to the later request when the earlier one's comes after it", async () => {
  const late = Promise.withResolvers<void>();
  const items = new Map<string, string>();
  received.length = 0;
  const earlier = { type: JSON_TYPE, body: '"ada"', after: late.promise };
  answers.set(`${own}/kept`, earlier);
  await withApp(items, "/kept", async () => {
    const pending = textOf("/kept");
    await vi.waitFor(() => {
      expect(received).toEqual(["/kept"]);
    });
    answers.set(`${own}/kept`, { type: JSON_TYPE, body: '"grace"' });
    expect(await textOf("/kept")).toBe('"grace"');
    late.resolve();
    expect(await pending).toBe('"ada"');
    await pause();
    expect(stored(items).map(({ body }) => body)).toEqual(['"grace"']);
  });
});

it("refreshes once at each launch when every answer differs", async () => {
  let count = 0;
  answers.set(`${own}/data`, {
    type: JSON_TYPE,
    get body() {
      count += 1;
      return String(count);
    },
  });
  const items = new Map<string, string>();
  for (const [shown, last] of [
    ['"bundled"', 2],
    ["2", 4],
  ] as const)
    await withApp(items, "/data", async (screen) => {
      expect(await textOf("/data")).toBe(shown);
      await vi.waitFor(() => {
        expect(screen.body).toBe(String(last));
      });
      await pause();
      await pause();
      expect(screen.refreshes).toBe(1);
      expect(count).toBe(last);
    });
});

it("asks once at a launch whose stored answer hasn't changed", async () => {
  received.length = 0;
  answers.set(`${own}/data`, { type: JSON_TYPE, body: '"stored"' });
  await withApp(storedEarlier("/data", 60), "/data", async (screen) => {
    expect(await textOf("/data")).toBe('"stored"');
    await pause();
    expect(screen.refreshes).toBe(0);
    expect(received).toEqual(["/data"]);
  });
});

it.each([
  "leaves the page before the launch's answer, signs out, and comes back",
  "leaves the page after the launch's answer, signs out, and comes back",
  "signs out on the page after the launch's answer",
  "signs out on the page before the launch's answer",
])(
  "asks the server, and doesn't use the launch's answer, when the person %s",
  async (order) => {
    const late = Promise.withResolvers<void>();
    const reload = Promise.withResolvers<void>();
    const items = new Map<string, string>();
    const isBefore = order.includes("before");
    const path = order.startsWith("leaves") ? "/other" : "/";
    received.length = 0;
    answers.set(`${own}/data`, {
      type: JSON_TYPE,
      body: '"ada"',
      after: late.promise,
    });
    answers.set(`${own}/sign-out`, { status: 204 });
    await withApp(items, "/data", async (screen) => {
      screen.until = reload.promise;
      const signOut = async (): Promise<void> => {
        history.replaceState(null, "", path);
        await textOf("/sign-out", { method: "POST" });
        answers.set(`${own}/data`, {
          type: JSON_TYPE,
          body: '"signed out"',
          headers: { "cache-control": "no-store" },
        });
      };
      expect(await textOf("/data")).toBe('"bundled"');
      await vi.waitFor(() => {
        expect(received).toEqual(["/data"]);
      });
      if (isBefore) await signOut();
      late.resolve();
      await vi.waitFor(() => {
        expect(screen.refreshes).toBe(1);
      });
      if (!isBefore) await signOut();
      history.replaceState(null, "", "/");
      expect(await textOf("/data")).toBe('"signed out"');
      reload.resolve();
      await vi.waitFor(() => {
        expect(screen.body).toBe('"signed out"');
      });
      expect(items.size).toBe(0);
    });
  },
);

it("neither stores nor shows the launch's answer when the person signed out before it came and the network then fails", async () => {
  const late = Promise.withResolvers<void>();
  const items = new Map<string, string>();
  received.length = 0;
  answers.set(`${own}/data`, {
    type: JSON_TYPE,
    body: '"ada"',
    after: late.promise,
  });
  answers.set(`${own}/sign-out`, { status: 204 });
  await withApp(items, "/data", async (screen) => {
    expect(await textOf("/data")).toBe('"bundled"');
    await vi.waitFor(() => {
      expect(received).toEqual(["/data"]);
    });
    await textOf("/sign-out", { method: "POST" });
    answers.set(`${own}/data`, { isLost: true });
    late.resolve();
    await vi.waitFor(() => {
      expect(screen.body).toBe('"bundled"');
    });
    expect(items.size).toBe(0);
  });
});

it.each([
  ["nothing", { type: JSON_TYPE, body: "1" }],
  ["another address that fails", { isLost: true }],
])(
  "asks once more for the page it launched on, to store it, when the refresh asks for %s",
  async (_, elsewhere) => {
    let count = 0;
    answers.set(`${own}/data`, {
      type: JSON_TYPE,
      get body() {
        count += 1;
        return String(count);
      },
    });
    answers.set(`${own}/other`, elsewhere);
    const items = storedEarlier("/data", 60);
    for (const [shown, last] of [
      ['"stored"', 2],
      ["2", 4],
    ] as const)
      await withApp(items, "/other", async (screen) => {
        expect(await textOf("/data")).toBe(shown);
        await vi.waitFor(() => {
          expect(stored(items).map(({ body }) => body)).toEqual([String(last)]);
        });
        await pause();
        expect(screen.refreshes).toBe(1);
        expect(count).toBe(last);
      });
  },
);

it("stores the new answer when the framework gives up the launch's request as the person leaves the page", async () => {
  answers.set(`${own}/data`, { type: JSON_TYPE, body: '"new"' });
  answers.set(`${own}/other`, { type: JSON_TYPE, body: '"other"' });
  const items = storedEarlier("/data", 60);
  await withApp(items, "/other", async () => {
    const controller = new AbortController();
    expect(await textOf("/data", { signal: controller.signal })).toBe(
      '"stored"',
    );
    history.replaceState(null, "", "/other");
    controller.abort();
    await vi.waitFor(() => {
      expect(stored(items).map(({ body }) => body)).toEqual(['"new"']);
    });
  });
});

it("doesn't ask again for the page it launched on when the server's answer can't be stored", async () => {
  received.length = 0;
  answers.set(`${own}/data`, {
    type: JSON_TYPE,
    body: '"new"',
    headers: { "cache-control": "no-store" },
  });
  const items = storedEarlier("/data", 60);
  await withApp(items, "/other", async (screen) => {
    expect(await textOf("/data")).toBe('"stored"');
    await vi.waitFor(() => {
      expect(screen.refreshes).toBe(1);
    });
    await pause();
    expect(received.filter((url) => url === "/data")).toHaveLength(1);
    expect(items.size).toBe(0);
  });
});

it.each([
  [60, '"stored"'],
  [3600, '"bundled"'],
])(
  "at launch, answers with data that it stored %i s ago or with the bundled data",
  async (age, shown) => {
    answers.set(`${own}/data`, { status: 500, type: JSON_TYPE });
    await withApp(storedEarlier("/data", age), "/data", async () => {
      expect(await textOf("/data")).toBe(shown);
      await pause();
    });
  },
);

it.each([401, 403])(
  "deletes a stored answer when the server says %i, and shows what it sent",
  async (status) => {
    const answer = { status, type: "text/html", body: "Sign in" };
    answers.set(`${own}/data`, answer);
    answers.set(`${own}/kept`, answer);
    for (const path of ["/data", "/kept"]) {
      const items = storedEarlier(path, 1);
      await withApp(items, path, async (screen) => {
        expect(await textOf(path)).toBe('"stored"');
        await vi.waitFor(() => {
          expect(screen).toMatchObject({ refreshes: 1, body: "Sign in" });
        });
        expect(items.size).toBe(0);
      });
    }
    const items = storedEarlier("/kept", 1);
    await withApp(items, "/kept", async () => {
      history.replaceState(null, "", "/home");
      expect(await textOf("/kept")).toBe("Sign in");
      expect(items.size).toBe(0);
      answers.set(`${own}/kept`, { isLost: true });
      await expect(textOf("/kept")).rejects.toThrow();
    });
  },
);

it("deletes a stored answer when its address now redirects inside the app", async () => {
  answers.set(`${own}/data`, { status: 302, location: "/sign-in" });
  const items = storedEarlier("/data", 1);
  await withApp(items, "/data", async (screen) => {
    const response = await fetch("/data", { redirect: "manual" });
    expect(await response.text()).toBe('"stored"');
    await vi.waitFor(() => {
      expect(screen.refreshes).toBe(1);
    });
    expect(items.size).toBe(0);
  });
});

it("neither stores nor reuses the answer to a request with an Authorization header", async () => {
  const init = { headers: { authorization: "Bearer ada" } };
  answers.set(`${own}/data`, { type: JSON_TYPE, body: '"ada"' });
  const items = storedEarlier("/data", 1);
  await withApp(items, "/data", async (screen) => {
    expect(await textOf("/data", init)).toBe('"ada"');
    expect(await textOf(new URL("/data", location.href).href, init)).toBe(
      '"ada"',
    );
    await pause();
    expect(screen.refreshes).toBe(0);
    expect(stored(items).map(({ body }) => body)).toEqual(['"stored"']);
  });
});

it("deletes and replaces what another window stored, and shows only what is stored now", async () => {
  const items = new Map<string, string>();
  await withApp(items, "/kept", async (_, openWindow) => {
    const first = fetch;
    const second = openWindow();
    const ask = async (from: typeof fetch): Promise<string> => {
      const response = await from("/kept");
      const body = await response.text();
      await pause();
      return body;
    };
    answers.set(`${own}/kept`, { type: JSON_TYPE, body: '"ada"' });
    expect(await ask(first)).toBe('"ada"');
    answers.set(`${own}/kept`, { type: JSON_TYPE, body: '"grace"' });
    expect(await ask(second)).toBe('"grace"');
    answers.set(`${own}/kept`, { isLost: true });
    expect(await ask(first)).toBe('"grace"');
    answers.set(`${own}/kept`, {
      type: JSON_TYPE,
      body: '"signed out"',
      headers: { "cache-control": "no-store" },
    });
    expect(await ask(first)).toBe('"signed out"');
    expect(items.size).toBe(0);
    answers.set(`${own}/kept`, { isLost: true });
    await expect(ask(second)).rejects.toThrow();
  });
});

it("doesn't show at launch what another window has deleted since the start", async () => {
  const answer = { status: 401, type: "text/html", body: "Sign in" };
  answers.set(`${own}/kept`, answer);
  await withApp(
    storedEarlier("/kept", 1),
    "/kept",
    async (screen, openWindow) => {
      const first = fetch;
      const shown = await openWindow()("/kept");
      expect(await shown.text()).toBe('"stored"');
      await vi.waitFor(() => {
        expect(screen.body).toBe("Sign in");
      });
      const response = await first("/kept");
      expect(await response.text()).toBe("Sign in");
    },
  );
});

it("doesn't store an answer that was asked for before another window changed what is stored", async () => {
  const items = new Map<string, string>();
  const late = Promise.withResolvers<void>();
  received.length = 0;
  await withApp(items, "/kept", async (_, openWindow) => {
    const answer = { type: JSON_TYPE, body: '"ada"', after: late.promise };
    answers.set(`${own}/kept`, answer);
    const pending = fetch("/kept");
    await vi.waitFor(() => {
      expect(received).toEqual(["/kept"]);
    });
    answers.set(`${own}/kept`, {
      type: JSON_TYPE,
      headers: { "cache-control": "no-store" },
    });
    await openWindow()("/kept");
    late.resolve();
    const response = await pending;
    expect(await response.text()).toBe('"ada"');
    await pause();
    expect(items.size).toBe(0);
  });
});

it("reads the store again only after another window wrote to it", async () => {
  const items = new Map<string, string>();
  await withApp(items, "/kept", async (screen, openWindow) => {
    const ask = async (body: string): Promise<void> => {
      answers.set(`${own}/kept`, { type: JSON_TYPE, body });
      expect(await textOf("/kept")).toBe(body);
      await pause();
      expect(stored(items).map((entry) => entry.body)).toEqual([body]);
    };
    await ask('"one"');
    screen.storeReads = 0;
    await ask('"two"');
    expect(screen.storeReads).toBe(0);
    const first = fetch;
    openWindow();
    history.replaceState(null, "", "/home");
    screen.storeReads = 0;
    await ask('"three"');
    expect(screen.storeReads).toBe(0);
    Object.assign(globalThis, { fetch: first });
    answers.set(`${own}/kept`, { isLost: true });
    expect(await textOf("/kept")).toBe('"three"');
    expect(screen.storeReads).toBe(1);
  });
});

it.each([
  [
    "fetch()",
    async () => {
      await textOf("/sign-out", { method: "POST" });
    },
  ],
  [
    "XMLHttpRequest",
    async () =>
      new Promise<void>((resolve) => {
        const request = new XMLHttpRequest();
        request.addEventListener("load", () => {
          resolve();
        });
        request.open("DELETE", "/sign-out");
        request.send();
      }),
  ],
  [
    "an HTML form",
    async () => {
      const form = document.createElement("form");
      form.method = "post";
      form.action = "/sign-out";
      document.body.append(form);
      form.requestSubmit();
      await vi.waitFor(() => {
        expect(received).toContain("/sign-out");
      });
    },
  ],
])(
  "doesn't store an answer that was asked for before the app changed something on its server with %s",
  async (_, signOut) => {
    const late = Promise.withResolvers<void>();
    const items = new Map<string, string>();
    received.length = 0;
    answers.set(`${own}/sign-out`, { status: 204 });
    answers.set(`${own}/kept`, {
      type: JSON_TYPE,
      body: '"ada"',
      after: late.promise,
    });
    await withApp(items, "/kept", async () => {
      const pending = textOf("/kept");
      await vi.waitFor(() => {
        expect(received).toEqual(["/kept"]);
      });
      await signOut();
      late.resolve();
      expect(await pending).toBe('"ada"');
      await pause();
      expect(items.size).toBe(0);
      expect(await textOf("/kept")).toBe('"ada"');
      await pause();
      expect(items.size).toBe(1);
    });
  },
);

it.each([false, true])(
  "doesn't store an answer that was asked for while the app was changing something on its server (the change fails: %s)",
  async (isLost) => {
    const change = Promise.withResolvers<void>();
    const late = Promise.withResolvers<void>();
    const items = new Map<string, string>();
    received.length = 0;
    answers.set(`${own}/sign-out`, {
      status: 204,
      after: change.promise,
      isLost,
    });
    answers.set(`${own}/kept`, {
      type: JSON_TYPE,
      body: '"ada"',
      after: late.promise,
    });
    await withApp(items, "/kept", async () => {
      const signOut = Promise.allSettled([
        fetch("/sign-out", { method: "POST" }),
      ]);
      await vi.waitFor(() => {
        expect(received).toEqual(["/sign-out"]);
      });
      const pending = textOf("/kept");
      await vi.waitFor(() => {
        expect(received).toHaveLength(2);
      });
      change.resolve();
      const [{ status }] = await signOut;
      expect(status).toBe(isLost ? "rejected" : "fulfilled");
      late.resolve();
      expect(await pending).toBe('"ada"');
      await pause();
      expect(items.size).toBe(0);
    });
  },
);

it("keeps an answer that is the same for everyone for the next launch, whatever its header", async () => {
  answers.set(`${own}/public`, {
    type: JSON_TYPE,
    body: '"new"',
    headers: { "cache-control": "" },
  });
  const items = storedEarlier("/public", 86_400);
  for (const shown of ['"stored"', '"new"'])
    await withApp(items, "/public", async (screen) => {
      expect(await textOf("/public")).toBe(shown);
      await pause();
      expect(screen.refreshes).toBe(0);
    });
});

it("tells which addresses are the app's own pages from the patterns that the framework names", async () => {
  const app = launch(Counter, { url: `http://${own}/` });
  const network = fetch;
  const { pageAt } = engine;
  const patterns = new Map<string, string>([
    ["/about", "/about"],
    ["/posts/1", "/posts/[id]"],
    ["/users/1", "/users/:id"],
    ["/files/a/b", "/files/$"],
    ["/docs/a", "/docs/*"],
  ]);
  try {
    for (const isAsync of [false, true]) {
      serverData({
        match: () => false,
        page: async ({ pathname }) => {
          const pattern = patterns.get(pathname) ?? null;
          return isAsync ? Promise.resolve(pattern) : pattern;
        },
        refresh() {},
      });
      const kinds = await Promise.all(
        [...patterns.keys(), "/api/session"].map(async (path) =>
          engine.pageAt(new URL(path, `http://${own}/`)),
        ),
      );
      expect(kinds).toEqual([
        "fixed",
        "parametric",
        "parametric",
        "parametric",
        "parametric",
        null,
      ]);
    }
  } finally {
    engine.pageAt = pageAt;
    Object.assign(globalThis, { fetch: network });
    await app.destroy();
  }
});

it.each([404, 410])(
  "shows a page that now answers %i in place of the bundled data",
  async (status) => {
    expect(
      await launchTwice(
        "/data",
        { status, type: JSON_TYPE, body: '"gone"' },
        true,
      ),
    ).toMatchObject({ first: '"bundled"', refreshes: 1, stored: [] });
  },
);

it("gives bundled answers their address, and follows a bundled redirect, without a connection", async () => {
  answers.set(`${own}/data`, { isLost: true });
  answers.set(`${own}/kept`, { isLost: true });
  await withApp(new Map(), "/data", async (_, openWindow) => {
    const { responses } = BUNDLED;
    Reflect.set(globalThis, "__nativium_routes", {
      id: "1",
      responses: {
        ...responses,
        "/kept": { status: 307, headers: [["location", "/data"]], body: "" },
      },
    });
    openWindow();
    for (const [path, redirected] of [
      ["/data", false],
      ["/kept", true],
    ] as const) {
      const response = await fetch(path);
      expect(response).toMatchObject({ url: `http://${own}/data`, redirected });
      expect(await response.text()).toBe('"bundled"');
    }
    const { type } = await fetch("/kept", { redirect: "manual" });
    expect(type).toBe("opaqueredirect");
  });
});

it("tells the build what every part of the app asked for", async () => {
  const app = launch(Counter, { url: `http://${own}/` });
  const network = fetch;
  answers.set(`${own}/data`, { type: "application/json", body: '"data"' });
  answers.set(`${own}/kept`, { type: "application/json", body: '"kept"' });
  try {
    for (const wanted of ["/data", "/kept"]) {
      Object.assign(globalThis, { fetch: network });
      serverData({
        match: ({ pathname }) => pathname === wanted,
        types: ["application/json"],
        refresh: () => {},
      });
      await fetch(wanted);
    }
    expect(Reflect.get(globalThis, "__nativium_page_data")).toEqual([
      "/data",
      "/kept",
    ]);
  } finally {
    Object.assign(globalThis, { fetch: network });
    Reflect.deleteProperty(globalThis, "__nativium_page_data");
    await app.destroy();
  }
});
