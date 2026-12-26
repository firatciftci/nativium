import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { afterAll, expect, it } from "vitest";
import type { Page } from "#web/load";
import { nativeHost } from "#renderer";
import { engine } from "#web/load";
import { launch } from "@nativium/core/headless";
import {
  setPrefetchTarget,
  takePrefetch,
} from "@nativium/core/internal/navigation";
import Counter from "./fixtures/Counter.ts";

const DATA = "/data.json";
const SIGN_OUT = "session=; Path=/; Max-Age=0";

const servers = [0, 1].map(() =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://host",
    );
    const { cookie = "" } = request.headers;
    const redirect = {
      "/out": "/welcome",
      "/logout": searchParams.get("redirect_uri"),
    }[pathname];
    if (pathname === "/in")
      response.setHeader("set-cookie", "session=ada; Path=/");
    if (redirect != null)
      response.writeHead(302, { "set-cookie": SIGN_OUT, location: redirect });
    if (pathname.endsWith(DATA))
      response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify(/session=(\w+)/u.exec(cookie)?.[1] ?? "nobody"),
    );
  }),
);
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
const [own = "", company = ""] = servers.map(
  (server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
);

afterAll(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

async function wait(time: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, time));
}

function speculate(kind: "prefetch" | "prerender", urls: Array<string>): void {
  const rules = document.createElement("script");
  rules.type = "speculationrules";
  rules.textContent = JSON.stringify({ [kind]: [{ urls }] });
  document.head.append(rules);
}

function noteEvents(): Array<string> {
  const events: Array<string> = [];
  const note =
    (name: string) =>
    (url: string): void => {
      events.push(`${name} ${new URL(url).pathname}`);
    };
  Object.assign(nativeHost() ?? {}, {
    prerender: note("prerender"),
    cancelPrerender: note("cancel"),
    reload: note("open"),
  });
  return events;
}

it.each<[name: string, href: string, page: Page, kept: string | undefined]>([
  ["drops prefetched data when signing out", "/out", "parametric", undefined],
  [
    "drops prefetched data when signing out at a company",
    `${company}/logout?client_id=app&redirect_uri=${encodeURIComponent(`${own}/welcome`)}`,
    "parametric",
    undefined,
  ],
  [
    "keeps prefetched data for a page that the app opens without asking the server",
    "/welcome",
    "fixed",
    `"ada"`,
  ],
])("on a full page load, %s", async (_, href, page, expected) => {
  const { pageAt } = engine;
  const app = launch(Counter, { url: `${own}/` });
  const left: Array<string> = [];
  Object.assign(nativeHost() ?? {}, {
    reload: (url: string) => {
      left.push(url);
    },
  });
  const target = {
    url: (shown: URL) => new URL(`${shown.pathname}${DATA}`, shown),
    fetch,
    types: ["application/json"],
  };
  try {
    setPrefetchTarget(target);
    await fetch("/in");
    speculate("prefetch", ["/welcome", "/other"]);
    engine.pageAt = () => page;
    await wait(300);
    location.assign(href);
    await wait(500);
    setPrefetchTarget(target);
    const kept = await Promise.all(
      ["/welcome", "/other"].map(async (address) =>
        takePrefetch(`${own}${address}${DATA}`)?.text(),
      ),
    );
    expect(left).toEqual([`${own}/welcome`]);
    expect(kept).toEqual([expected, expected]);
  } finally {
    engine.pageAt = pageAt;
    await app.destroy();
  }
});

it("doesn't prerender a page again while a form's POST to it is opening", async () => {
  const { pageAt } = engine;
  const app = launch(Counter, { url: `${own}/` });
  const events = noteEvents();
  try {
    engine.pageAt = () => "fixed";
    speculate("prerender", ["/welcome"]);
    await wait(100);
    const form = document.createElement("form");
    form.method = "post";
    form.action = "/welcome";
    document.body.append(form);
    form.submit();
    await wait(100);
    document.body.append(document.createElement("p"));
    await wait(100);
    expect(events).toEqual([
      "prerender /welcome",
      "cancel /welcome",
      "open /welcome",
    ]);
  } finally {
    engine.pageAt = pageAt;
    await app.destroy();
  }
});

it("drops prerendered pages when the app leaves for another site, and again on the way back", async () => {
  const { pageAt } = engine;
  const app = launch(Counter, { url: `${own}/` });
  const events = noteEvents();
  try {
    engine.pageAt = () => "fixed";
    app.auth.followsRedirects = false;
    speculate("prerender", ["/before"]);
    await wait(100);
    location.assign(
      `${company}/logout?client_id=app&redirect_uri=${encodeURIComponent(`${own}/welcome`)}`,
    );
    await wait(100);
    speculate("prerender", ["/welcome"]);
    await wait(100);
    app.auth.sessions[0]?.finish(`${own}/welcome`);
    await wait(100);
    expect(events).toEqual([
      "prerender /before",
      "cancel /before",
      "prerender /welcome",
      "cancel /welcome",
      "open /welcome",
    ]);
  } finally {
    engine.pageAt = pageAt;
    await app.destroy();
  }
});
