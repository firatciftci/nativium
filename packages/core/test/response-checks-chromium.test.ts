import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const SCRIPT = "ran.push(new URL(document.currentScript.src).pathname);";
const MODULE = "ran.push(new URL(import.meta.url).pathname); export {};";
const SHEET = "p.probe { color: rgb(1, 2, 3); }";
const BODIES: Record<string, [type: string, body: string]> = {
  "/a.js": ["text/javascript", SCRIPT],
  "/m.js": ["text/javascript", MODULE],
  "/a.css": ["text/css", SHEET],
  "/broken.js": ["text/javascript", "const secret ="],
  "/throws.js": ["text/javascript", 'throw new Error("secret");'],
  "/later.js": [
    "text/javascript",
    'addEventListener("later", () => { throw new Error("secret"); });',
  ],
  "/moved.js": ["text/javascript", ""],
  "/import.css": ["text/css", '@import "/a.css?type=text/plain";'],
  "/a.txt": ["text/plain", "data"],
};
const servers = [0, 1].map(() =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://host",
    );
    const [type, body] = BODIES[pathname] ?? [
      "text/html",
      "<!doctype html><title>x</title><body></body>",
    ];
    const wanted = searchParams.get("type") ?? type;
    if (pathname === "/moved.js") {
      response.statusCode = 302;
      response.setHeader("location", searchParams.get("to") ?? "/");
    }
    if (wanted !== "none") response.setHeader("content-type", wanted);
    if (!searchParams.has("nocors"))
      response.setHeader("access-control-allow-origin", "*");
    if (searchParams.has("nosniff"))
      response.setHeader("x-content-type-options", "nosniff");
    const corp = searchParams.get("corp");
    if (corp != null) response.setHeader("cross-origin-resource-policy", corp);
    response.end(body);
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
const sibling = `http://localhost:${otherPort}`;
const other = `http://127.0.0.1:${otherPort}`;
const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

function hashOf(algorithm: string, text: string): string {
  const digest = createHash(algorithm).update(text).digest("base64");
  return `${algorithm}-${digest}`;
}

const WRONG = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const WRONG_384 = `sha384-${"A".repeat(64)}`;
const RIGHT = hashOf("sha256", SCRIPT);
const SETUP = `const ran = [];
globalThis.ran = ran;
const p = document.createElement("p");
p.className = "probe";
document.body.append(p);
const load = (name, attributes) => new Promise((resolve) => {
  const element = document.createElement(name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  element.onload = () => { resolve("load"); };
  element.onerror = () => { resolve("error"); };
  document.head.append(element);
});
const script = async (src, attributes = {}) => [await load("script", { src, ...attributes }), ran];
const sheet = async (href, attributes = {}) => [await load("link", { rel: "stylesheet", href, ...attributes }), getComputedStyle(p).color];
const heard = async (src, attributes) => {
  const errors = [];
  const listen = (event) => { errors.push([event.message, new URL(event.filename || "about:blank").pathname, event.lineno, event.error?.message ?? null]); event.preventDefault(); };
  addEventListener("error", listen);
  const result = await load("script", { src, ...attributes });
  dispatchEvent(new Event("later"));
  removeEventListener("error", listen);
  return [result, errors];
};
const rules = async (href, attributes) => {
  const result = await sheet(href, attributes);
  try {
    return [result, document.styleSheets[document.styleSheets.length - 1].cssRules.length];
  } catch (error) {
    return [result, error.name, error.message];
  }
};
const mapped = (url, hash) => {
  const map = document.createElement("script");
  map.type = "importmap";
  map.textContent = JSON.stringify({ integrity: { [url]: hash } });
  document.head.append(map);
};
const get = async (url, init) => {
  try {
    const response = await fetch(url, init);
    return [response.status, response.type, await response.text()];
  } catch (error) {
    return error.name;
  }
};`;

const CASES: Record<string, string> = {
  "what a page whose code replaced Request loads": `(async () => {
    const kept = Request;
    globalThis.Request = class { constructor() { throw new Error("replaced"); } };
    try {
      return [
        await script(other + "/a.js?nocors"),
        await script("/m.js?replaced", { type: "module" }),
        await sheet(other + "/a.css?nocors"),
      ];
    } finally {
      globalThis.Request = kept;
    }
  })()`,
  "a script with the right hash": `script("/a.js", { integrity: "${RIGHT}" })`,
  "a script with a wrong hash": `script("/a.js", { integrity: "${WRONG}" })`,
  "a script with one right hash of two": `script("/a.js", { integrity: "${WRONG} ${RIGHT}" })`,
  "a script whose stronger hash is wrong": `script("/a.js", { integrity: "${RIGHT} ${WRONG_384}" })`,
  "a script whose weaker hash is wrong": `script("/a.js", { integrity: "${WRONG} ${hashOf("sha512", SCRIPT)}" })`,
  "a script with a hash and options": `script("/a.js", { integrity: "${RIGHT}?x=1" })`,
  "a script with a signature's key only": `script("/a.js", { integrity: "ed25519-AAAA" })`,
  "a script with a right hash and a signature's key": `script("/a.js", { integrity: "${RIGHT} ed25519-JrQLj5P/89iXES9+vFgrIy29clF9CC/oPPsw3c5D0bs=" })`,
  "a script with a wrong hash and a signature's key": `script("/a.js", { integrity: "${WRONG} ed25519-JrQLj5P/89iXES9+vFgrIy29clF9CC/oPPsw3c5D0bs=" })`,
  "a script with a hash in base64url": `script("/a.js", { integrity: "${RIGHT.replaceAll("+", "-").replaceAll("/", "_")}" })`,
  "a script with an unknown algorithm": `script("/a.js", { integrity: "md5-AAAA" })`,
  "a script with no hash in the attribute": `script("/a.js", { integrity: "sha256-" })`,
  "a script with the algorithm in capitals": `script("/a.js", { integrity: "${WRONG.replace("sha", "SHA")}" })`,
  "a script with a dash in the algorithm": `script("/a.js", { integrity: "${WRONG.replace("sha", "sha-")}" })`,
  "another origin's script with the right hash and CORS": `script(other + "/a.js", { integrity: "${RIGHT}", crossorigin: "" })`,
  "another origin's script with a wrong hash and CORS": `script(other + "/a.js", { integrity: "${WRONG}", crossorigin: "" })`,
  "another origin's script with the right hash and no CORS": `script(other + "/a.js", { integrity: "${RIGHT}" })`,
  "a module with the right hash": `script("/m.js?right", { type: "module", integrity: "${hashOf("sha256", MODULE)}" })`,
  "a module with a wrong hash": `script("/m.js?wrong", { type: "module", integrity: "${WRONG}" })`,
  "a module with the right hash in the import map": `(mapped("/m.js?mapped-right", "${hashOf("sha256", MODULE)}"), script("/m.js?mapped-right", { type: "module" }))`,
  "a module with a wrong hash in the import map": `(mapped("/m.js?mapped-wrong", "${WRONG}"), script("/m.js?mapped-wrong", { type: "module" }))`,
  "a module whose attribute replaces the import map's hash": `(mapped("/m.js?mapped-own", "${WRONG}"), script("/m.js?mapped-own", { type: "module", integrity: "${hashOf("sha256", MODULE)}" }))`,
  "a stylesheet with the right hash": `sheet("/a.css", { integrity: "${hashOf("sha384", SHEET)}" })`,
  "a stylesheet with a wrong hash": `sheet("/a.css", { integrity: "${WRONG}" })`,
  "fetch() with the right hash": `get("/a.txt", { integrity: "${hashOf("sha256", "data")}" })`,
  "fetch() with a wrong hash": `get("/a.txt", { integrity: "${WRONG}" })`,
  "fetch() of a data: URL with a wrong hash": `get("data:,x", { integrity: "${WRONG}" })`,
  "fetch() with a hash and an opaque answer": `get(other + "/a.txt", { mode: "no-cors", integrity: "${hashOf("sha256", "data")}" })`,
  "another origin's script without a CORS header": `script(other + "/a.js?nocors")`,
  "another origin's script that asks for CORS and gets no header": `script(other + "/a.js?nocors", { crossorigin: "" })`,
  "another origin's module without a CORS header": `script(other + "/m.js?nocors", { type: "module" })`,
  "the page's own script that redirects to another origin": `script("/moved.js?to=" + encodeURIComponent(other + "/a.js?nocors"))`,
  "another origin's stylesheet without a CORS header": `rules(other + "/a.css?nocors")`,
  "another origin's stylesheet that asks for CORS and gets no header": `sheet(other + "/a.css?nocors", { crossorigin: "" })`,
  "another origin's stylesheet with CORS": `rules(other + "/a.css", { crossorigin: "" })`,
  ...Object.fromEntries(
    ["broken", "throws", "later"].map((file) => [
      `another origin's ${file}.js without a CORS header`,
      `heard(other + "/${file}.js?nocors")`,
    ]),
  ),
  "a script sent as text": `script("/a.js?type=text/plain")`,
  "a script sent as text with nosniff": `script("/a.js?type=text/plain&nosniff")`,
  "a script sent as JavaScript with nosniff": `script("/a.js?type=application/x-javascript;charset=utf-8&nosniff")`,
  "a script sent without a type with nosniff": `script("/a.js?type=none&nosniff")`,
  "a script sent as an image": `script("/a.js?type=image/png")`,
  "a script sent as CSV": `script("/a.js?type=text/csv")`,
  "a script sent as video": `script("/a.js?type=video/mp4")`,
  "a script sent as JSON": `script("/a.js?type=application/json")`,
  "a module sent as text": `script("/m.js?type=text/plain", { type: "module" })`,
  "a stylesheet sent as text": `sheet("/a.css?type=text/plain")`,
  "a stylesheet sent as text with nosniff": `sheet("/a.css?type=text/plain&nosniff")`,
  "a stylesheet sent without a type": `sheet("/a.css?type=none")`,
  "a stylesheet sent without a type with nosniff": `sheet("/a.css?type=none&nosniff")`,
  "another origin's stylesheet sent as text": `sheet(other + "/a.css?type=text/plain")`,
  "an imported stylesheet sent as text": `sheet("/import.css")`,
  ...Object.fromEntries(
    ["same-origin", "same-site", "cross-origin", "Same-Origin", "none"].flatMap(
      (corp) => [
        [
          `another origin's script with the policy ${corp}`,
          `script(other + "/a.js?corp=${corp}")`,
        ],
        [
          `another origin's script with CORS and the policy ${corp}`,
          `script(other + "/a.js?corp=${corp}", { crossorigin: "" })`,
        ],
        [
          `fetch() of another origin with the policy ${corp}`,
          `get(other + "/a.txt?corp=${corp}", { mode: "no-cors" })`,
        ],
      ],
    ),
  ),
  "another port's script with the policy same-site": `script(sibling + "/a.js?corp=same-site")`,
  "another port's fetch() with the policy same-origin": `get(sibling + "/a.txt?corp=same-origin", { mode: "no-cors" })`,
  "another origin's stylesheet with the policy same-origin": `sheet(other + "/a.css?corp=same-origin")`,
  "the page's own script with the policy same-origin": `script("/a.js?corp=same-origin")`,
  "fetch() with CORS and the policy same-origin": `get(other + "/a.txt?corp=same-origin")`,
};

type Result = { result: unknown; errors: Array<string> };

function cleaned(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value)
      .replaceAll(own, "")
      .replaceAll(sibling, "SIBLING")
      .replaceAll(other, "OTHER"),
  ) as unknown;
}

function codeOf(call: string): string {
  return `(async (other, sibling) => { ${SETUP} return ${call}; })(${JSON.stringify(other)}, ${JSON.stringify(sibling)})`;
}

async function inChromium(call: string): Promise<Result> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(own);
    const errors: Array<string> = [];
    page.on("console", (message) => {
      if (
        message.type() === "error" &&
        !message.text().startsWith("Failed to load")
      )
        errors.push(message.text());
    });
    return { result: await page.evaluate(codeOf(call)), errors };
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
  try {
    const evaluate = Reflect.get(globalThis, "eval") as (
      source: string,
    ) => unknown;
    const result = await evaluate(codeOf(call));
    return {
      result,
      errors: log.mock.calls
        .map(([message]) => String(message))
        .filter((message) => !message.startsWith("Failed to load")),
    };
  } finally {
    clearInterval(settling);
    log.mockRestore();
    await app.destroy();
  }
}

it("says what to use instead of a signature's key", async () => {
  const app = launch(Counter, { url: own });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(
      fetch(`${own}/a.txt`, { integrity: "ed25519-AAAA" }),
    ).rejects.toThrow("Failed to fetch");
    expect(log.mock.calls.flat().join("\n")).toContain(
      "Nativium doesn't check signatures, so it doesn't load the resource. Use a sha256, sha384, or sha512 hash instead.",
    );
  } finally {
    log.mockRestore();
    await app.destroy();
  }
});

it.each(Object.entries(CASES))(
  "judges %s as Chromium does",
  async (_, call) => {
    const expected = await inChromium(call);
    const actual = await inEngine(call);
    expect(cleaned(actual)).toEqual(cleaned(expected));
  },
  30_000,
);
