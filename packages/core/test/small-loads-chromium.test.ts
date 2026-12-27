import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import {
  sharedChromium,
  WITHOUT_SYSTEM_NOTIFICATIONS,
} from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const BODIES: Record<string, [type: string, body: string | Buffer]> = {
  "/page": ["text/html", "<!doctype html><body></body>"],
  "/a.vtt": ["text/vtt", "WEBVTT\n\n00:00.000 --> 00:01.000\nhi"],
  "/a.png": ["image/png", PNG],
  "/a.txt": ["text/plain", "data"],
  "/worker.js": [
    "text/javascript",
    `const notes = [];
addEventListener("activate", (event) => event.waitUntil(clients.claim()));
addEventListener("securitypolicyviolation", ({ effectiveDirective, blockedURI }) => notes.push(\`worker \${effectiveDirective} \${blockedURI}\`));
addEventListener("message", ({ data, ports }) => {
  const shown = data.map((icon) => registration.showNotification(icon, { icon }));
  Promise.all(shown).then(() => setTimeout(() => ports[0].postMessage(notes), 300));
});`,
  ],
};
const CSP = "content-security-policy";
const asked: Array<string> = [];
const urls: Array<string> = [];
const servers = [0, 1].map((index) =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://host",
    );
    const id = searchParams.get("id");
    if (id != null) asked.push(`${index} ${id}`);
    const [type, body] = BODIES[pathname] ?? ["text/plain", ""];
    const policy = searchParams.get("policy");
    const report = searchParams.get("report");
    const target = searchParams.get("to");
    response.writeHead(target == null ? 200 : 302, {
      "content-type": type,
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      ...(policy != null && { [CSP]: policy }),
      ...(report != null && { [`${CSP}-report-only`]: report }),
      ...(target != null && { location: target }),
    });
    response.end(body);
  }),
);
for (const server of servers) {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  urls.push(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
}
const [origin = "", other = ""] = urls;
const browser = await chromium.connect(inject("chromium"));
const notifying = await sharedChromium({
  channel: "chromium",
  args: [
    "--enable-blink-features=NotificationContentImage",
    WITHOUT_SYSTEM_NOTIFICATIONS,
  ],
});

afterAll(async () => {
  await browser.close();
  await notifying.close();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

type Given = { origin: string; other: string };

async function load({ origin, other }: Given): Promise<Array<string>> {
  const notes: Array<string> = [];
  const pause = async (): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, 150);
    });
  document.addEventListener("securitypolicyviolation", (event) => {
    notes.push(
      `${event.disposition} ${event.effectiveDirective} ${event.violatedDirective} ${event.blockedURI} on ${(event.target as Element).nodeName}`,
    );
  });
  const files = (name: string, id: string): Array<[string, string]> => [
    ["own", `${origin}/${name}?id=${id}-own`],
    ["elsewhere", `${other}/${name}?id=${id}-elsewhere`],
  ];
  const redirected = (name: string, id: string): string =>
    `${origin}/${name}?id=${id}-start&to=${encodeURIComponent(`${other}/${name}?id=${id}-redirected`)}`;
  const make = (
    name: string,
    attributes: Record<string, string>,
    children: Array<Element> = [],
  ): Element => {
    const element = document.createElement(name);
    for (const [key, value] of Object.entries(attributes))
      element.setAttribute(key, value);
    element.append(...children);
    return element;
  };
  const tracks = [
    ...files("a.vtt", "track").map(([title, src]) => [title, src, null]),
    ...files("a.vtt", "cors").map(([title, src]) => [title, src, ""]),
    ["redirected", redirected("a.vtt", "track"), ""],
  ] as Array<[string, string, string | null]>;
  for (const [title, src, crossorigin] of tracks) {
    const track = make("track", { src, default: "", kind: "captions" });
    for (const type of ["load", "error"])
      track.addEventListener(type, () => {
        notes.push(`track ${crossorigin} ${title} ${type}`);
      });
    const attributes = crossorigin == null ? {} : { crossorigin };
    document.body.append(make("video", attributes, [track]));
    await pause();
  }
  for (const [title, href] of files("a.txt", "prefetch")) {
    const link = make("link", { rel: "prefetch", href });
    for (const type of ["load", "error"])
      link.addEventListener(type, () => {
        notes.push(`prefetch ${title} ${type}`);
      });
    document.head.append(link);
    await pause();
  }
  for (const [, poster] of files("a.png", "poster")) {
    const src = `${origin}/none.mp4`;
    document.body.append(make("video", { poster, src, preload: "none" }));
    await pause();
  }
  return notes;
}

async function download({ origin, other }: Given): Promise<Array<string>> {
  const notes: Array<string> = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    notes.push(
      `${event.disposition} ${event.effectiveDirective} ${event.blockedURI}`,
    );
  });
  await navigator.serviceWorker.register("/worker.js");
  const registration = (await navigator.serviceWorker
    .ready) as ServiceWorkerRegistration & {
    backgroundFetch: {
      fetch: (id: string, input: unknown) => Promise<unknown>;
    };
  };
  const files: Record<string, unknown> = {
    own: `${origin}/a.txt?id=own`,
    elsewhere: `${other}/a.txt?id=elsewhere`,
    redirected: `${origin}/a.txt?id=start&to=${encodeURIComponent(`${other}/a.txt?id=redirected`)}`,
    both: [`${origin}/a.txt?id=both`, `${other}/a.txt?id=both`],
  };
  for (const [name, input] of Object.entries(files))
    try {
      await registration.backgroundFetch.fetch(name, input);
      notes.push(`${name} started`);
    } catch (error) {
      notes.push(
        `${name} ${(error as Error).name} ${(error as Error).message}`,
      );
    }
  await new Promise((resolve) => {
    setTimeout(resolve, 600);
  });
  await registration.unregister();
  return notes;
}

async function notify({ origin, other }: Given): Promise<Array<string>> {
  const notes: Array<string> = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    notes.push(
      `${event.disposition} ${event.effectiveDirective} ${event.blockedURI}`,
    );
  });
  await navigator.serviceWorker.register("/worker.js");
  const registration = await navigator.serviceWorker.ready;
  for (const from of [origin, other]) {
    const picture = (id: string): string =>
      `${from}/a.png?id=${id}-${from === origin ? "own" : "elsewhere"}`;
    const options = {
      icon: picture("icon"),
      badge: picture("badge"),
      image: picture("image"),
      actions: [{ action: "a", title: "a", icon: picture("action") }],
    };
    await registration.showNotification(from, options);
  }
  await new Promise((resolve) => {
    setTimeout(resolve, 300);
  });
  return notes;
}

async function notifyFromWorker({
  origin,
  other,
  meta,
  script,
}: Given & { meta: string; script: string }): Promise<Array<string>> {
  const notes: Array<string> = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    notes.push(`page ${event.effectiveDirective} ${event.blockedURI}`);
  });
  if (meta !== "") {
    const element = document.createElement("meta");
    element.httpEquiv = "content-security-policy";
    element.content = meta;
    document.head.append(element);
  }
  await navigator.serviceWorker.register(script);
  const registration = await navigator.serviceWorker.ready;
  const icons = (id: string): Array<string> => [
    `${origin}/a.png?id=${id}-own`,
    `${other}/a.png?id=${id}-elsewhere`,
  ];
  for (const icon of icons("page"))
    await registration.showNotification(icon, { icon });
  const { port1, port2 } = new MessageChannel();
  const answered = new Promise<Array<string>>((resolve) => {
    port1.addEventListener("message", ({ data }) => {
      resolve(data as Array<string>);
    });
    port1.start();
  });
  registration.active?.postMessage(icons("worker"), [port2]);
  return [...(await answered), ...notes];
}

type Policy = { policy?: string; report?: string };

async function compare(
  run: (given: Given) => Promise<Array<string>>,
  { policy, report }: Policy,
): Promise<{ requests: Array<string>; expected: Array<string> }> {
  const page = new URL("/page", origin);
  if (policy != null) page.searchParams.set("policy", policy);
  if (report != null) page.searchParams.set("report", report);
  const context = await browser.newContext();
  const tab = await context.newPage();
  await tab.goto(page.href);
  asked.length = 0;
  const expected = await tab.evaluate(run, { origin, other });
  await tab.waitForTimeout(300);
  const expectedRequests = asked.toSorted();
  await context.close();
  const app = launch(Counter, {
    url: page.href,
    ...(policy != null && { contentSecurityPolicy: policy }),
    ...(report != null && { contentSecurityPolicyReportOnly: report }),
  });
  const settling = setInterval(() => {
    app.settle();
  }, 5);
  try {
    asked.length = 0;
    const found = await run({ origin, other });
    const notes = found.filter((note) => !note.includes("style-src-elem"));
    expect(new Set(notes)).toEqual(new Set(expected));
    return { requests: asked.toSorted(), expected: expectedRequests };
  } finally {
    clearInterval(settling);
    await app.destroy();
  }
}

it.each<Policy>([
  { policy: "img-src 'self'; media-src 'self'" },
  { policy: "default-src 'self'; style-src 'unsafe-inline'" },
  { policy: "default-src 'self'; style-src 'unsafe-inline'; connect-src *" },
  { policy: "default-src 'none'; style-src 'unsafe-inline'" },
  { report: "default-src 'self'; style-src 'unsafe-inline'" },
])(
  "loads the tracks, prefetches, and posters that a page may, under %j, as Chromium does",
  { timeout: 60_000 },
  async (policy) => {
    const { requests, expected } = await compare(load, policy);
    expect(requests).toEqual(expected);
  },
);

it.each([
  { policy: "connect-src 'self'", isElsewhereAsked: false },
  { report: "default-src 'self'", isElsewhereAsked: true },
])(
  "starts the background fetches that a page may, under %j, as Chromium does",
  { timeout: 60_000 },
  async ({ isElsewhereAsked, ...policy }) => {
    const { requests } = await compare(download, policy);
    const elsewhere = ["0 both", "1 both", "1 elsewhere"];
    expect(requests).toEqual(
      [
        "0 own",
        "0 start",
        "1 redirected",
        ...(isElsewhereAsked ? elsewhere : []),
      ].toSorted(),
    );
  },
);

it.each<Policy>([
  {},
  { policy: "img-src 'self'" },
  { report: "img-src 'none'" },
])(
  "shows the pictures of a notification that a page may, under %j, as Chromium does",
  { timeout: 60_000 },
  async ({ policy, report }) => {
    const page = new URL("/page", origin);
    if (policy != null) page.searchParams.set("policy", policy);
    if (report != null) page.searchParams.set("report", report);
    const context = await notifying.newContext({
      permissions: ["notifications"],
    });
    const tab = await context.newPage();
    await tab.goto(page.href);
    asked.length = 0;
    const expected = await tab.evaluate(notify, { origin, other });
    const expectedRequests = asked.toSorted();
    await context.close();
    const app = launch(Counter, {
      url: page.href,
      ...(policy != null && { contentSecurityPolicy: policy }),
      ...(report != null && { contentSecurityPolicyReportOnly: report }),
    });
    app.permissions.set("notifications", "granted");
    try {
      const found = await notify({ origin, other });
      const sent = app.notifications.shown.flatMap(
        ({ icon, badge, image, buttons }) => [
          icon,
          badge,
          image,
          ...buttons.map((button) => button.icon),
        ],
      );
      const requests = sent
        .filter((url) => url !== "")
        .map(
          (url) =>
            `${url.startsWith(origin) ? 0 : 1} ${new URL(url).searchParams.get("id")}`,
        );
      expect(found.toSorted()).toEqual(expected.toSorted());
      expect(requests.toSorted()).toEqual(expectedRequests);
    } finally {
      const registration = await navigator.serviceWorker.ready;
      await registration.unregister();
      await app.destroy();
    }
  },
);

it.each([
  { policy: "", meta: "img-src 'self'" },
  { policy: "img-src 'self'", meta: "" },
])(
  "holds the pictures of a notification to the policy of the page or the worker that shows it, under %j, as Chromium does",
  { timeout: 60_000 },
  async ({ policy, meta }) => {
    const query = policy === "" ? "" : `?${new URLSearchParams({ policy })}`;
    const url = `${origin}/page${query}`;
    const given = { origin, other, meta, script: `/worker.js${query}` };
    const context = await notifying.newContext({
      permissions: ["notifications"],
    });
    const tab = await context.newPage();
    await tab.goto(url);
    asked.length = 0;
    const expected = await tab.evaluate(notifyFromWorker, given);
    const expectedRequests = asked.toSorted();
    await context.close();
    const app = launch(Counter, {
      url,
      ...(policy !== "" && { contentSecurityPolicy: policy }),
    });
    app.permissions.set("notifications", "granted");
    try {
      const found = await notifyFromWorker(given);
      expect(found.toSorted()).toEqual(expected.toSorted());
      const sent = app.notifications.shown
        .map(({ icon }) => icon)
        .filter((icon) => icon !== "");
      const requested = sent.map((icon) => {
        const { origin: from, searchParams } = new URL(icon);
        return `${from === origin ? 0 : 1} ${searchParams.get("id")}`;
      });
      expect(requested.toSorted()).toEqual(expectedRequests);
    } finally {
      await app.destroy();
    }
  },
);
