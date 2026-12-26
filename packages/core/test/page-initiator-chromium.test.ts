import type { AddressInfo } from "node:net";
import type { Page } from "playwright-core";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import type { HeadlessFrame } from "@nativium/core/headless";
import { nativeHost } from "#renderer";
import { AbortController } from "#web/events";
import { ask } from "#web/load";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const requests: Array<string> = [];
const servers = [0, 1].map(() =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://host",
    );
    if (pathname.startsWith("/api"))
      requests.push(
        [
          request.method,
          pathname,
          request.headers["sec-fetch-site"],
          request.headers.cookie,
        ].join(" "),
      );
    response.setHeader("content-type", "text/html");
    if (pathname === "/")
      response.setHeader("set-cookie", [
        "strict=1; Path=/; SameSite=Strict",
        "lax=1; Path=/; SameSite=Lax",
      ]);
    const body =
      pathname === "/ad"
        ? `<a target="_top" style="position: fixed; inset: 0" href="${searchParams.get("to") ?? ""}">x</a>`
        : `<body>${pathname}</body>`;
    setTimeout(
      () => {
        response.end(body);
      },
      pathname === "/api/slow" ? 1000 : 0,
    );
  }),
);
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, resolve);
  });
const ports = servers.map((server) => (server.address() as AddressInfo).port);
const own = `http://127.0.0.1:${ports[0]}`;
const other = `http://localhost:${ports[1]}`;
const browser = await chromium.connect(inject("chromium"));
const held: { app: ReturnType<typeof launch> | null } = { app: null };
const left: Array<string> = [];

beforeEach(async () => {
  requests.length = 0;
  left.length = 0;
  held.app = launch(Counter, { url: `${own}/` });
  Object.assign(nativeHost() ?? {}, {
    reload: (href: string) => {
      left.push(new URL(href).pathname);
    },
  });
  await fetch("/");
});

afterEach(async () => {
  await held.app?.destroy();
});

afterAll(async () => {
  await browser.close();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

async function opened(): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(`${own}/`);
  return page;
}

async function wait(time: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, time));
}

it("asks for the page that another site's frame sends the app to as that site, as Chromium does", async () => {
  const page = await opened();
  await page.evaluate((src) => {
    const frame = document.createElement("iframe");
    frame.src = src;
    document.body.append(frame);
  }, `${other}/ad?to=${own}/api/delete`);
  await page.frameLocator("iframe").locator("a").click();
  await page.waitForURL("**/api/delete");
  await page.close();
  const expected = requests.splice(0);
  expect(expected).toEqual(["GET /api/delete cross-site lax=1"]);
  const app = held.app ?? launch(Counter);
  const frame = document.createElement("iframe");
  frame.src = `${other}/ad`;
  document.body.append(frame);
  await wait(100);
  const view = app.natives.frame(frame) as HeadlessFrame & {
    navigateTop: (url: string) => void;
  };
  view.navigateTop(`${own}/api/delete`);
  await vi.waitFor(() => {
    expect(requests).toEqual(expected);
  });
});

it("asks as another site when it isn't known who asked for a page", async () => {
  await ask({
    url: new URL(`${own}/api/page`),
    initiator: null,
    body: null,
    signal: new AbortController().signal,
  });
  expect(requests).toEqual(["GET /api/page cross-site lax=1"]);
});

it.each([
  ["a frame goes to another page", "frames[0].location.href = '/third'"],
  ["a frame goes back", "history.back()"],
])(
  "does what Chromium does when %s while the page's own load waits",
  async (_, act) => {
    const code = `(async () => {
    const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));
    const frame = document.createElement("iframe");
    frame.src = "/first";
    document.body.append(frame);
    await wait(300);
    frames[0].location.href = "/second";
    await wait(300);
    location.href = "/api/slow";
    await wait(200);
    ${act};
    await wait(300);
    return frames[0].location.pathname;
  })()`;
    const page = await opened();
    const shown = await page.evaluate(code);
    await wait(1500);
    const isLeft = new URL(page.url()).pathname === "/api/slow";
    await page.close();
    requests.length = 0;
    const evaluate = Reflect.get(globalThis, "eval") as (
      source: string,
    ) => unknown;
    const found = await evaluate(code);
    await wait(1500);
    expect([found, left]).toEqual([shown, isLeft ? ["/api/slow"] : []]);
  },
);
