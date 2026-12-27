import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import { launch } from "@nativium/core/headless";
import { byCodeUnit } from "@nativium/core/internal/output";
import Counter from "./fixtures/Counter.ts";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const BODIES: Record<string, [type: string, body: string | Buffer]> = {
  "/a.css": ["text/css", "p.probe { color: rgb(1, 2, 3); }"],
  "/a.js": ["text/javascript", "globalThis.ran = (globalThis.ran ?? 0) + 1;"],
  "/m.js": ["text/javascript", 'import "/dep.js?of=m"; export default 1;'],
  "/dep.js": ["text/javascript", "export default 2;"],
  "/a.png": ["image/png", PNG],
  "/a.txt": ["text/plain", "data"],
  "/a.woff2": ["font/woff2", "not a font"],
  "/a.vtt": ["text/vtt", "WEBVTT"],
  "/a.mp4": ["video/mp4", "not a video"],
  "/a.html": ["text/html", "<!doctype html><p>page"],
};
const seen: Array<{ at: string; accept: string; key: string }> = [];
const servers = [0, 1].map(() =>
  createServer((request, response) => {
    const { pathname, search, searchParams } = new URL(
      request.url ?? "/",
      "http://host",
    );
    const { accept = "", host = "" } = request.headers;
    seen.push({
      at: `${host}${pathname}${search}`,
      accept: accept.replace(
        /(?:image\/\w+,)+(.*),application\/signed.*/,
        "$1",
      ),
      key: pathname,
    });
    const found = pathname === "/" ? BODIES["/a.html"] : BODIES[pathname];
    response.writeHead(found == null ? 404 : 200, {
      "content-type": searchParams.get("type") ?? found?.[0] ?? "text/plain",
      "cache-control": "no-store",
      ...(!searchParams.has("nocors") && {
        "access-control-allow-origin": "*",
      }),
    });
    response.end(found?.[1] ?? "missing");
  }),
);
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
const [ownPort = 0, otherPort = 0] = servers.map(
  (server) => (server.address() as AddressInfo).port,
);
const own = `http://localhost:${ownPort}`;
const other = `http://127.0.0.1:${otherPort}`;
const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

const SETUP = `const p = document.createElement("p");
p.className = "probe";
document.body.append(p);
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const heard = [];
const make = (name, attributes) => {
  const element = document.createElement(name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  for (const type of ["load", "error"]) element.addEventListener(type, () => { heard.push(name + " " + (attributes.rel ?? "") + " " + type); });
  return element;
};
const add = async (name, attributes) => {
  const element = make(name, attributes);
  const count = heard.length;
  document.head.append(element);
  for (let waited = 0; waited < 40 && heard.length === count; waited++) await pause(10);
  return element;
};
const link = (rel, href, attributes = {}) => add("link", { rel, href, ...attributes });
const preload = (as, href, attributes = {}) => link("preload", href, { as, ...attributes });`;

const FILES: Record<string, string> = {
  style: "/a.css",
  script: "/a.js",
  font: "/a.woff2",
  fetch: "/a.txt",
  track: "/a.vtt",
  audio: "/a.mp4",
  video: "/a.mp4",
  document: "/a.html",
  embed: "/a.html",
  object: "/a.html",
  worker: "/a.js",
  sharedworker: "/a.js",
  audioworklet: "/a.js",
  manifest: "/a.txt",
  json: "/a.txt",
  bogus: "/a.css",
  "": "/a.css",
};

const CASES: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(FILES).flatMap(([as, file]) => [
      [`a preload as "${as}"`, `preload("${as}", "${file}")`],
      [
        `a preload with CORS as "${as}"`,
        `preload("${as}", "${file}", { crossorigin: "" })`,
      ],
      [`a missing preload as "${as}"`, `preload("${as}", "/none")`],
      [
        `a preload of an unknown type as "${as}"`,
        `preload("${as}", "${file}", { type: "x/unknown" })`,
      ],
      [
        `a module preload as "${as}"`,
        `link("modulepreload", "/dep.js", { as: "${as}" })`,
      ],
    ]),
  ),
  "a preload with as in capitals": `preload("STYLE", "/a.css")`,
  "a preload without as": `link("preload", "/a.css")`,
  "a preload without href": `add("link", { rel: "preload", as: "style" })`,
  "a preload with an empty href": `preload("style", "")`,
  "a preload with a broken address": `preload("style", "http://[")`,
  "a preload of a data: address": `preload("style", "data:text/css,p{}")`,
  "a preload for a query that matches": `preload("style", "/a.css", { media: "screen" })`,
  "a preload for a query that doesn't match": `preload("style", "/a.css", { media: "print" })`,
  "a preload of a style sheet sent as text": `preload("style", "/a.css?type=text/plain")`,
  "a preload of a script sent as text": `preload("script", "/a.js?type=text/plain")`,
  "a preload with a known type": `preload("style", "/a.css", { type: "text/css" })`,
  "a preload with a wrong hash": `preload("style", "/a.css", { integrity: "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" })`,
  ...Object.fromEntries(
    ["style", "script", "font", "fetch"].map((as) => [
      `another origin's preload without CORS as ${as}`,
      `preload("${as}", other + "${FILES[as]}?nocors")`,
    ]),
  ),
  "another origin's preload that asks for CORS": `preload("style", other + "/a.css?nocors", { crossorigin: "" })`,
  "a server that isn't there": `preload("style", "http://127.0.0.1:9/a.css")`,
  "a module preload": `link("modulepreload", "/dep.js")`,
  "a module preload with an import": `link("modulepreload", "/m.js")`,
  "a missing module preload": `link("modulepreload", "/none")`,
  "a module preload sent as text": `link("modulepreload", "/dep.js?type=text/plain")`,
  "a module preload after its module": `(async () => { await add("script", { type: "module", src: "/dep.js?before" }); await link("modulepreload", "/dep.js?before"); })()`,
  "a prefetch that the page's policy refuses": `(async () => { const meta = document.createElement("meta"); meta.httpEquiv = "content-security-policy"; meta.content = "default-src 'none'; script-src 'self' 'unsafe-eval'"; document.head.append(meta); await link("prefetch", "/a.css"); })()`,
  "a prefetch": `link("prefetch", "/a.css")`,
  "a prefetch as a style sheet": `link("prefetch", "/a.css", { as: "style" })`,
  "a missing prefetch": `link("prefetch", "/none")`,
  "a preconnect": `link("preconnect", other)`,
  "a dns-prefetch": `link("dns-prefetch", other)`,
  "a preload that is also a style sheet": `link("preload stylesheet", "/a.css", { as: "style" })`,
  "a preload that isn't in the document": `(async () => { make("link", { rel: "preload", as: "style", href: "/a.css" }); await pause(300); })()`,
  "a preload in the body": `(async () => { document.body.append(make("link", { rel: "preload", as: "style", href: "/a.css" })); await pause(300); })()`,
  "a preload that moves": `(async () => { const element = await preload("style", "/a.css"); document.body.append(element); await pause(300); })()`,
  "a preload whose address changes at once": `(async () => { const element = make("link", { rel: "preload", as: "style", href: "/none" }); document.head.append(element); element.setAttribute("href", "/a.css"); await pause(300); })()`,
  "a preload whose address changes later": `(async () => { const element = await preload("style", "/a.css?1"); element.setAttribute("href", "/a.css?2"); await pause(300); })()`,
  "a preload whose address is set again": `(async () => { const element = await preload("style", "/a.css"); element.setAttribute("href", "/a.css"); await pause(300); })()`,
  "a preload whose as comes last": `(async () => { const element = make("link", { rel: "preload", href: "/a.css" }); document.head.append(element); await pause(50); element.setAttribute("as", "style"); await pause(300); })()`,
  "a preload whose rel comes last": `(async () => { const element = make("link", { as: "style", href: "/a.css" }); document.head.append(element); await pause(50); element.setAttribute("rel", "preload"); await pause(300); })()`,
  "a preload whose crossorigin comes last": `(async () => { const element = await preload("style", "/a.css"); element.setAttribute("crossorigin", ""); await pause(300); })()`,
  "the same preload twice": `(async () => { await preload("style", "/a.css"); await preload("style", "/a.css"); })()`,
  "the same preload twice at once": `Promise.all([preload("style", "/a.css"), preload("style", "/a.css")])`,
  "a style sheet after its preload": `(async () => { await preload("style", "/a.css"); await link("stylesheet", "/a.css"); return getComputedStyle(p).color; })()`,
  "a style sheet beside its preload": `(async () => { await Promise.all([preload("style", "/a.css"), link("stylesheet", "/a.css")]); return getComputedStyle(p).color; })()`,
  "two style sheets after one preload": `(async () => { await preload("style", "/a.css"); await link("stylesheet", "/a.css"); await link("stylesheet", "/a.css"); })()`,
  "a style sheet after its missing preload": `(async () => { await preload("style", "/none"); await link("stylesheet", "/none"); })()`,
  "a style sheet with CORS after its preload with CORS": `(async () => { await preload("style", "/a.css", { crossorigin: "" }); await link("stylesheet", "/a.css", { crossorigin: "" }); })()`,
  "a style sheet with CORS after its preload without": `(async () => { await preload("style", "/a.css"); await link("stylesheet", "/a.css", { crossorigin: "" }); })()`,
  "a style sheet after its preload as a script": `(async () => { await preload("script", "/a.css"); await link("stylesheet", "/a.css"); })()`,
  "a style sheet after its prefetch": `(async () => { await link("prefetch", "/a.css"); await link("stylesheet", "/a.css"); })()`,
  "a script after its preload": `(async () => { await preload("script", "/a.js"); await add("script", { src: "/a.js" }); return ran; })()`,
  "a script that runs twice after one preload": `(async () => { await preload("script", "/a.js?twice"); await add("script", { src: "/a.js?twice" }); await add("script", { src: "/a.js?twice" }); })()`,
  "a module after its module preload": `(async () => { await link("modulepreload", "/dep.js?later"); await add("script", { type: "module", src: "/dep.js?later" }); })()`,
  "a module after its preload with CORS": `(async () => { await preload("script", "/dep.js?cors", { crossorigin: "" }); await add("script", { type: "module", src: "/dep.js?cors" }); })()`,
  "fetch() after its preload with CORS": `(async () => { await preload("fetch", "/a.txt", { crossorigin: "" }); return (await fetch("/a.txt")).text(); })()`,
  "fetch() beside its preload with CORS": `(async () => { const [, text] = await Promise.all([preload("fetch", "/a.txt", { crossorigin: "" }), fetch("/a.txt").then((answer) => answer.text())]); return text; })()`,
  "fetch() twice after its preload with CORS": `(async () => { await preload("fetch", "/a.txt", { crossorigin: "" }); await fetch("/a.txt"); return (await fetch("/a.txt")).text(); })()`,
  "fetch() after its preload without CORS": `(async () => { await preload("fetch", "/a.txt"); return (await fetch("/a.txt")).text(); })()`,
  ...Object.fromEntries(
    [
      { headers: { authorization: "Bearer mine" } },
      { headers: { accept: "application/json" } },
      { headers: { "accept-language": "tr" } },
      { cache: "default" },
      { cache: "reload" },
      { cache: "no-cache" },
      { cache: "force-cache" },
      { mode: "same-origin" },
      { credentials: "include" },
      { credentials: "omit" },
      { redirect: "error" },
      { referrerPolicy: "no-referrer" },
      { priority: "low" },
      { keepalive: true },
    ].map((init) => [
      `fetch() with ${JSON.stringify(init)} after its preload`,
      `(async () => { await preload("fetch", "/a.txt", { crossorigin: "" }); return fetch("/a.txt", ${JSON.stringify(init)}).then((answer) => answer.text(), (error) => error.name); })()`,
    ]),
  ),
  "fetch() that a later policy refuses after its preload": `(async () => { addEventListener("securitypolicyviolation", ({ effectiveDirective }) => { heard.push(effectiveDirective); }); await preload("fetch", "/a.txt", { crossorigin: "" }); const meta = document.createElement("meta"); meta.httpEquiv = "content-security-policy"; meta.content = "connect-src 'none'"; document.head.append(meta); const text = await fetch("/a.txt").then((answer) => answer.text(), (error) => error.name); await pause(100); return text; })()`,
  "fetch() with a header after its preload": `(async () => { await preload("fetch", "/a.txt", { crossorigin: "" }); return (await fetch("/a.txt", { headers: { "x-mine": "1" } })).text(); })()`,
  "fetch() that skips the cache after its preload": `(async () => { await preload("fetch", "/a.txt", { crossorigin: "" }); return (await fetch("/a.txt", { cache: "no-store" })).text(); })()`,
  "fetch() after a preload that failed": `(async () => { await preload("fetch", "/none", { crossorigin: "" }); return (await fetch("/none")).status; })()`,
  "a preload that the page's policy refuses": `(async () => { const meta = document.createElement("meta"); meta.httpEquiv = "content-security-policy"; meta.content = "style-src 'self'; script-src 'self' 'unsafe-eval'; img-src 'self'; font-src 'self'; connect-src 'self'"; document.head.append(meta); for (const [as, file] of [["style", "/a.css"], ["script", "/a.js"], ["image", "/a.png"], ["font", "/a.woff2"], ["fetch", "/a.txt"]]) await preload(as, other + file); })()`,
};

type Result = { result: unknown; heard: unknown; requests: Array<string> };

function codeOf(call: string): string {
  return `(async (other) => { ${SETUP} const result = await ${call}; return { heard, result: ["string", "number"].includes(typeof result) ? result : null }; })(${JSON.stringify(other)})`;
}

function requestsSince(start: number): Array<string> {
  return seen
    .slice(start)
    .filter(({ key }) => key !== "/" && key !== "/favicon.ico")
    .map(({ at, accept }) =>
      `${at} ${accept}`
        .replace(`localhost:${ownPort}`, "")
        .replace(`127.0.0.1:${otherPort}`, "OTHER"),
    )
    .toSorted(byCodeUnit);
}

async function inChromium(call: string): Promise<Result> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(own);
    const start = seen.length;
    const found = await page.evaluate<Omit<Result, "requests">>(codeOf(call));
    return { ...found, requests: requestsSince(start) };
  } finally {
    await context.close();
  }
}

async function inEngine(call: string): Promise<Result> {
  const app = launch(Counter, { url: own });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const settling = setInterval(() => {
    app.settle();
  }, 5);
  const start = seen.length;
  try {
    const evaluate = Reflect.get(globalThis, "eval") as (
      source: string,
    ) => Promise<Omit<Result, "requests">>;
    const found = await evaluate(codeOf(call));
    return { ...found, requests: requestsSince(start) };
  } finally {
    clearInterval(settling);
    log.mockRestore();
    await app.destroy();
  }
}

it("answers a picture's preload without fetching it", async () => {
  for (const call of [
    `preload("image", "/a.png")`,
    `add("link", { rel: "preload", as: "image", imagesrcset: "/a.png 1x" })`,
  ])
    expect(await inEngine(call)).toEqual({
      result: null,
      heard: ["link preload load"],
      requests: [],
    });
});

it("fires no event on a preload that's removed at once, as in Chromium", async () => {
  const call = `(async () => { const element = make("link", { rel: "preload", as: "style", href: "/a.css" }); document.head.append(element); element.remove(); await pause(300); })()`;
  for (const run of [inChromium, inEngine]) {
    const { heard } = await run(call);
    expect(heard).toEqual([]);
  }
}, 30_000);

it.each(Object.entries(CASES))(
  "treats %s as Chromium does",
  async (_, call) => {
    const expected = await inChromium(call);
    const actual = await inEngine(call);
    expect(actual).toEqual(expected);
  },
  30_000,
);
