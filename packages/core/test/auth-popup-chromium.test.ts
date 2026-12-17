import type { AddressInfo } from "node:net";
import type * as OidcClient from "oidc-client-ts";
import type { Page } from "playwright-core";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { OAuth2Server } from "oauth2-mock-server";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

type Setup = { app: string; idp: string; login: string };

const require = createRequire(import.meta.url);
const OIDC = readFileSync(
  new URL(
    "browser/oidc-client-ts.js",
    `file://${path.dirname(path.dirname(require.resolve("oidc-client-ts")))}/`,
  ),
  "utf8",
);

const idp = new OAuth2Server();
await idp.issuer.keys.generate("RS256");
await idp.start(0, "127.0.0.1");

const login = createServer((_, response) => {
  response.writeHead(200, { "content-type": "text/html" });
  response.end("<!doctype html><title>Sign in</title><form></form>");
});

const PAGES: Record<string, string> = {
  "/": "<!doctype html><html><body></body></html>",
  "/callback.html": `<!doctype html><script>opener.postMessage({ url: location.href, name: window.name, isTop: top === window, parent: parent === window }, location.origin); window.close();</script>`,
  "/silent.html": "<!doctype html><title>silent</title>",
  "/order.html": `<!doctype html><script>opener.order = ["inline 1"];</script><script src="/order.js"></script><script>opener.order.push("inline 2 " + typeof Loaded);</script>`,
  "/order.js": `var Loaded = 1; opener.order.push("external");`,
  "/oidc.js": OIDC,
  "/oidc-callback.html": `<!doctype html><script src="/oidc.js"></script><script>new oidc.UserManager({ authority: "x", client_id: "x", redirect_uri: "x" }).signinPopupCallback();</script>`,
};

const app = createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  const body = PAGES[path] ?? PAGES["/"] ?? "";
  response.writeHead(200, {
    "content-type": path.endsWith(".js")
      ? "text/javascript"
      : "text/html; charset=utf-8",
  });
  response.end(body);
});

for (const server of [app, login])
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

const portOf = (server: typeof app): number =>
  (server.address() as AddressInfo).port;
const setup: Setup = {
  app: `http://127.0.0.1:${portOf(app)}`,
  idp: idp.issuer.url ?? "",
  login: `http://127.0.0.1:${portOf(login)}`,
};

const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
  await idp.stop();
  for (const server of [app, login])
    await new Promise((resolve) => {
      server.close(resolve);
    });
});

async function inChromium<T>(
  scenario: (setup: Setup) => Promise<T>,
  prepare?: (page: Page) => Promise<void>,
): Promise<T> {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`${setup.app}/`);
    await prepare?.(page);
    return await page.evaluate(scenario, setup);
  } finally {
    await page.context().close();
  }
}

async function compare<T>(
  scenario: (setup: Setup) => Promise<T>,
): Promise<ReturnType<typeof launch>> {
  const expected = await inChromium(scenario);
  const nativium = launch(Counter, { url: `${setup.app}/` });
  expect(await scenario(setup)).toEqual(expected);
  return nativium;
}

it("hands the redirect back to the opener of a sign-in popup, as Chromium does", async () => {
  const nativium = await compare(async ({ app, idp }) => {
    const authorize = `${idp}/authorize?client_id=app&response_type=code&state=s1&redirect_uri=${encodeURIComponent(`${app}/callback.html`)}`;
    const received = new Promise<MessageEvent>((resolve) => {
      addEventListener("message", resolve, { once: true });
    });
    const popup = window.open(
      authorize,
      "signin",
      "popup,width=400,height=600",
    );
    const message = await received;
    const data = message.data as { url: string };
    const waited = Date.now();
    while (popup?.closed === false && Date.now() - waited < 3000)
      await new Promise((resolve) => setTimeout(resolve, 20));
    return {
      isWindow: popup != null,
      isSource: message.source === popup,
      origin: message.origin === app,
      data: { ...data, url: data.url.replace(/code=[^&]+/u, "code=C") },
      closed: popup?.closed,
    };
  });
  expect(nativium.auth.sessions.map((session) => session.state)).toEqual([
    "done",
  ]);
  await nativium.destroy();
});

it("starts a blank popup's sign-in when its location is set, and lets the opener read the same-origin redirect", async () => {
  const nativium = await compare(async ({ app, idp }) => {
    const popup = window.open("", "poll", "width=400,height=600");
    const blank = popup?.location.href;
    if (popup != null)
      popup.location.href = `${idp}/authorize?client_id=app&response_type=code&state=s2&redirect_uri=${encodeURIComponent(`${app}/silent.html`)}`;
    let href = "";
    const started = Date.now();
    while (!href.includes("code=") && Date.now() - started < 3000) {
      try {
        href = popup?.location.href ?? "";
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    popup?.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    return {
      blank,
      href: href.replace(app, "").replace(/code=[^&]+/u, "code=C"),
      closed: popup?.closed,
    };
  });
  await nativium.destroy();
});

it("blocks a pending sign-in popup's cross-origin members and cancels it on close()", async () => {
  const nativium = await compare(async ({ app, login }) => {
    const popup = window.open(
      `${login}/?client_id=app&redirect_uri=${encodeURIComponent(`${app}/callback.html`)}`,
      "pending",
      "popup",
    );
    const errors: Array<Array<string>> = [];
    const started = Date.now();
    while (errors.length === 0 && Date.now() - started < 3000) {
      try {
        void popup?.location.href;
      } catch (error) {
        errors.push([(error as Error).name, (error as Error).message]);
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    for (const read of [() => popup?.document, () => popup?.name])
      try {
        read();
      } catch (error) {
        errors.push([(error as Error).name, (error as Error).message]);
      }
    const before = popup?.closed;
    popup?.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { errors, before, after: popup?.closed };
  });
  expect(nativium.auth.sessions.map((session) => session.state)).toEqual([
    "canceled",
  ]);
  await nativium.destroy();
});

it("signs in through oidc-client-ts in a popup against a local OIDC provider", async () => {
  const scenario = async ({ app, idp }: Setup): Promise<unknown> => {
    const oidc = Reflect.get(globalThis, "oidcClient") as typeof OidcClient;
    const manager = new oidc.UserManager({
      authority: idp,
      client_id: "app",
      redirect_uri: `${app}/oidc-callback.html`,
      scope: "openid profile",
    });
    const user = await manager.signinPopup();
    return {
      sub: user.profile.sub,
      type: user.token_type,
      hasToken: user.access_token.length > 0,
      scope: user.scope,
    };
  };
  const expected = await inChromium(scenario, async (page) => {
    await page.addScriptTag({ content: `${OIDC};window.oidcClient = oidc;` });
  });
  const nativium = launch(Counter, { url: `${setup.app}/` });
  Reflect.set(globalThis, "oidcClient", await import("oidc-client-ts"));
  try {
    expect(await scenario(setup)).toEqual(expected);
  } finally {
    Reflect.deleteProperty(globalThis, "oidcClient");
    await nativium.destroy();
  }
});

it("follows a top-level redirect sign-in back into the app, as Chromium does", async () => {
  const authorize = `${setup.idp}/authorize?client_id=app&response_type=code&state=s3&redirect_uri=${encodeURIComponent(`${setup.app}/landing.html`)}`;
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${setup.app}/`);
  await Promise.all([
    page.waitForURL(/landing/u),
    page.evaluate((url) => {
      location.assign(url);
    }, authorize),
  ]);
  const expected = page
    .url()
    .replace(setup.app, "")
    .replace(/code=[^&]+/u, "code=C");
  await page.context().close();
  const nativium = launch(Counter, { url: `${setup.app}/` });
  try {
    location.assign(authorize);
    const started = Date.now();
    while (!location.href.includes("landing") && Date.now() - started < 3000)
      await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      location.href.replace(setup.app, "").replace(/code=[^&]+/u, "code=C"),
    ).toBe(expected);
  } finally {
    await nativium.destroy();
  }
});

it("runs a callback page's scripts in document order, as Chromium does", async () => {
  const nativium = await compare(async ({ app, idp }) => {
    window.open(
      `${idp}/authorize?client_id=app&response_type=code&redirect_uri=${encodeURIComponent(`${app}/order.html`)}`,
    );
    const started = Date.now();
    const read = (): Array<string> =>
      (Reflect.get(globalThis, "order") as Array<string> | undefined) ?? [];
    while (read().length < 3 && Date.now() - started < 3000)
      await new Promise((resolve) => setTimeout(resolve, 20));
    return read();
  });
  Reflect.deleteProperty(globalThis, "order");
  await nativium.destroy();
});

it("closes the popup when the person cancels the sign-in sheet", async () => {
  const nativium = launch(Counter, { url: `${setup.app}/` });
  try {
    nativium.auth.followsRedirects = false;
    const popup = window.open(
      `${setup.login}/?client_id=app&redirect_uri=${encodeURIComponent(`${setup.app}/callback.html`)}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(popup?.closed).toBe(false);
    nativium.auth.sessions[0]?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(popup?.closed).toBe(true);
  } finally {
    await nativium.destroy();
  }
});
