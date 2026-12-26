import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import { nativeHost } from "#renderer";
import { grantActivation, resetActivation } from "#web/events";
import { launch } from "@nativium/core/headless";
import { sharedChromium } from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.ts";

const SOURCE = readFileSync(
  new URL("fixtures/navigation/sandbox.js", import.meta.url),
  "utf8",
);

function report(what: string): string {
  return `try { parent.log.push('${what}') } catch {}`;
}

const PAGE = `<!doctype html><body onload="${report("body onload")}"><p id=p onclick="${report("onclick")}">x</p><script>${report("classic")}</script><script type=module>${report("module")}</script><script src="/script.js"></script>`;

type Answer = {
  status?: number;
  location?: string;
  type?: string;
  body?: string;
  isNosniff?: boolean;
  delay?: number;
};

async function serve(
  answer: (path: string) => Answer,
): Promise<{
  origin: string;
  requests: Array<string>;
  close: () => Promise<void>;
}> {
  const requests: Array<string> = [];
  const server = createServer((request, response) => {
    const path = request.url?.split("?", 1)[0] ?? "/";
    requests.push(`${request.method} ${path}`);
    const {
      status = 200,
      location,
      type,
      body = "",
      isNosniff = false,
      delay = 0,
    } = answer(path);
    if (location != null) response.setHeader("location", location);
    if (type != null) response.setHeader("content-type", type);
    if (isNosniff) response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("access-control-allow-origin", "*");
    response.writeHead(status);
    setTimeout(() => {
      response.end(body);
    }, delay);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => {
        server.close(resolve);
      });
    },
  };
}

const HTML = "text/html; charset=utf-8";
const other = await serve(() => ({ type: HTML, body: PAGE }));
const ANSWERS: Record<string, Answer> = {
  "/": { type: HTML, body: "<!doctype html><body></body>" },
  "/script.js": { type: "text/javascript", body: report("external") },
  "/redirect": { status: 302, location: `${other.origin}/page.html` },
  "/redirect-late": { status: 301, location: "/redirect" },
  "/redirect-own": { status: 302, location: "/page.html?redirected" },
  "/redirect-kept": { status: 307, location: `${other.origin}/page.html` },
  "/redirect-mailto": { status: 302, location: "mailto:a@b.c" },
  "/plain": { type: "text/plain", body: PAGE },
  "/plain-line": { type: "text/plain; charset=utf-8", body: "\n&lt;b> & c" },
  "/json": { type: "application/json", body: `{"a": "<script>1</script>"}` },
  "/problem": { type: "application/problem+json", body: `{"a": "<b>"}` },
  "/style.css": { type: "text/css", body: "p > a { color: red }" },
  "/twice": { type: "text/html, text/html; charset=utf-8", body: PAGE },
  "/twice-text": { type: `text/html; a="x,y", text/plain`, body: PAGE },
  "/quoted-html": { type: `text/plain; a="x, text/html;y"`, body: PAGE },
  "/quoted-text": { type: `text/html; a="x, text/plain;y"`, body: PAGE },
  "/svg": {
    type: "image/svg+xml",
    body: `<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>`,
  },
  "/xhtml": {
    type: "application/xhtml+xml",
    body: `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head><body><p>page</p><script>${report("xhtml")}</script></body></html>`,
  },
  "/untyped": { body: PAGE },
  "/untyped-text": { body: `text ${PAGE}` },
  "/untyped-nosniff": { body: PAGE, isNosniff: true },
  "/slow": { type: HTML, body: PAGE, delay: 2000 },
  "/quiet": { type: HTML, body: "<!doctype html><p>quiet</p>" },
  "/missing": { status: 404, type: HTML, body: PAGE },
};
const EXTERNAL = "/external/";
const own = await serve((path) =>
  path.startsWith(EXTERNAL)
    ? { type: HTML, body: decodeURIComponent(path.slice(EXTERNAL.length)) }
    : (ANSWERS[path] ?? { type: HTML, body: PAGE }),
);
const browser = await chromium.connect(inject("chromium"));
const full = await sharedChromium({ channel: "chromium" });
const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
  await full.close();
  await own.close();
  await other.close();
});

const SECTIONS: Array<[string, number]> = [
  ["contents", 0],
  ["later flags", 0],
  ["moments", 0],
  ["when flags are read", 0],
  ["nested", 0],
  ["moves", 0],
  ["forms", 0],
  ["navigations", 0],
  ["navigations", 1],
  ["navigations", 2],
  ["popups", 0],
  ["answers", 0],
  ["answers", 1],
  ["answers", 2],
  ["answers", 3],
  ["back to a redirect", 0],
  ["outside", 0],
  ["outside", 1],
];

it.each(SECTIONS)(
  "isolates a sandboxed frame as Chromium does: %s %i",
  { timeout: 60_000 },
  async (section, variant) => {
    const source = `(${SOURCE.trim().replace(/;$/u, "")})(${JSON.stringify(section)}, ${variant})`;
    const tab = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    await tab.goto(`${own.origin}/`);
    const expected = JSON.parse(String(await tab.evaluate(source))) as unknown;
    await tab.close();
    const app = launch(Counter, { url: `${own.origin}/` });
    try {
      other.requests.length = 0;
      const found = JSON.parse(String(await evaluate(source))) as unknown;
      expect(found).toEqual(expected);
      expect(other.requests).toEqual([]);
    } finally {
      await app.destroy();
    }
  },
);

const EXTERNAL_FLAGS = [
  null,
  "",
  "allow-forms",
  "allow-popups",
  "allow-popups-to-escape-sandbox",
  "allow-top-navigation",
  "allow-top-navigation-by-user-activation",
  "allow-top-navigation-to-custom-protocols",
];
const EXTERNAL_LINK = `<a href="nativium-no-app:open">open</a>`;
const EXTERNAL_SCRIPT = `<script>setTimeout(() => { location.href = "nativium-no-app:open"; }, 100)</script>`;

function externalFrame(sandbox: string | null, isTapped: boolean): string {
  const attribute = sandbox == null ? "" : `sandbox="${sandbox}"`;
  const markup = `${EXTERNAL_LINK}${isTapped ? "" : EXTERNAL_SCRIPT}`;
  return `<iframe ${attribute} srcdoc="${markup.replaceAll('"', "&quot;")}"></iframe>`;
}

async function isBlockedInChromium(
  sandbox: string | null,
  isTapped: boolean,
): Promise<boolean> {
  const tab = await full.newPage();
  const answers: Array<string> = [];
  tab.on("console", (message) => {
    answers.push(message.text());
  });
  tab.on("requestfailed", (request) => {
    answers.push(request.url());
  });
  const page = encodeURIComponent(externalFrame(sandbox, isTapped));
  await tab.goto(`${own.origin}${EXTERNAL}${page}`);
  if (isTapped) await tab.frameLocator("iframe").locator("a").click();
  await vi.waitFor(() => {
    expect(answers.join(" ")).toMatch(/blocked by sandbox|nativium-no-app:/u);
  }, 10_000);
  await tab.waitForTimeout(500);
  await tab.close();
  return answers.some((text) =>
    text.includes("external protocol blocked by sandbox"),
  );
}

async function isBlockedInApp(
  sandbox: string | null,
  isTapped: boolean,
): Promise<boolean> {
  const app = launch(Counter, { url: `${own.origin}/` });
  const opened: Array<string> = [];
  const host = nativeHost();
  if (host != null)
    host.openURL = (url) => {
      opened.push(url);
    };
  try {
    if (isTapped) grantActivation();
    else resetActivation();
    document.body.insertAdjacentHTML(
      "beforeend",
      externalFrame(sandbox, isTapped),
    );
    const frame = document.querySelector("iframe");
    await vi.waitFor(() => {
      expect(frame?.contentDocument?.links).toHaveLength(1);
    });
    const loaded = frame?.contentDocument;
    if (isTapped) loaded?.querySelector("a")?.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
    expect(frame?.contentDocument).toBe(loaded);
    return opened.length === 0;
  } finally {
    await app.destroy();
  }
}

it.each([false, true])(
  "blocks another app's link in a sandboxed frame as Chromium does, tapped: %s",
  { timeout: 60_000 },
  async (isTapped) => {
    const errors = vi.spyOn(console, "error").mockReturnValue();
    const expected: Record<string, boolean> = {};
    const found: Record<string, boolean> = {};
    for (const flags of EXTERNAL_FLAGS) {
      const name = String(flags);
      const sandbox =
        flags == null ? null : `allow-same-origin allow-scripts ${flags}`;
      expected[name] = await isBlockedInChromium(sandbox, isTapped);
      found[name] = await isBlockedInApp(sandbox, isTapped);
    }
    errors.mockRestore();
    expect(new Set(Object.values(expected))).toEqual(new Set([true, false]));
    expect(found).toEqual(expected);
  },
);

const NESTED: Record<string, string> = {
  "a page": `<iframe src="/quiet"></iframe>`,
  "an isolated page": `<iframe src="/page.html" sandbox="allow-scripts"></iframe>`,
  "a redirect to another origin": `<iframe src="/redirect"></iframe>`,
  "a late redirect to another origin": `<iframe src="/redirect-late"></iframe>`,
  "another app's link": `<iframe src="mailto:a@b.c"></iframe>`,
  "a redirect to another app": `<iframe src="/redirect-mailto"></iframe>`,
  "a frame removed at once": `<iframe src="/page.html"></iframe><script>document.querySelector("iframe").remove()</script>`,
  "a frame removed while it loads": `<iframe src="/slow"></iframe><script>setTimeout(() => { document.querySelector("iframe").remove(); }, 100)</script>`,
};

async function loadOuter(path: string): Promise<Array<string>> {
  const log: Array<string> = [];
  Object.assign(globalThis, { log });
  const frame = document.createElement("iframe");
  const loaded = new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      log.push("timed out");
      resolve();
    }, 3000);
    frame.addEventListener("load", () => {
      log.push("frame load");
      clearTimeout(timer);
      resolve();
    });
  });
  frame.src = path;
  document.body.append(frame);
  await loaded;
  await new Promise((resolve) => {
    setTimeout(resolve, 60);
  });
  frame.remove();
  return log;
}

it(
  "loads a frame's page around a nested frame that is isolated, removed, or sent to another origin or app, as Chromium does",
  { timeout: 60_000 },
  async () => {
    const tab = await full.newPage();
    await tab.goto(`${own.origin}/`);
    const app = launch(Counter, { url: `${own.origin}/` });
    const host = nativeHost();
    if (host != null) host.openURL = () => {};
    const expected: Record<string, Array<string>> = {};
    const found: Record<string, Array<string>> = {};
    try {
      for (const [name, nested] of Object.entries(NESTED)) {
        const page = `<!doctype html><body><script>addEventListener("DOMContentLoaded", () => { ${report("DOMContentLoaded")} }); addEventListener("load", () => { ${report("load")} });</script>${nested}</body>`;
        const path = `${EXTERNAL}${encodeURIComponent(page)}`;
        expected[name] = await tab.evaluate(loadOuter, path);
        found[name] = await loadOuter(path);
      }
    } finally {
      await tab.close();
      await app.destroy();
    }
    for (const events of Object.values(expected))
      expect(events).toEqual(["DOMContentLoaded", "load", "frame load"]);
    expect(found).toEqual(expected);
  },
);
