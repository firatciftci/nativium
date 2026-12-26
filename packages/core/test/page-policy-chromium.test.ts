import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import { loadAppPage, showPage } from "@nativium/core/internal/navigation";
import Counter from "./fixtures/Counter.ts";

const CSP = "content-security-policy";
const HASH = "'sha256-qvp7yN13juG45t0CfNqkMOFx7id29gmMY0l8szTdwHo='";
const mark = (name: string): string => `(parent.marks ??= []).push('${name}')`;
const MARK_LATER = `const mark = (name) => { (parent.marks ??= []).push(name); };
const fill = (element, name) => { mark(name); element.innerHTML = "<script>parent.marks.push('script " + name + "')</scr" + "ipt><p>" + name + "</p>"; };`;
const ELEMENTS = `${MARK_LATER}
const define = (name, made) => { if (customElements.get(name) == null) customElements.define(name, made); };
define("x-connected", class extends HTMLElement { connectedCallback() { fill(this, "connected"); } });
define("x-changed", class extends HTMLElement { static observedAttributes = ["value"]; attributeChangedCallback() { fill(this, "changed"); } });
define("x-made", class extends HTMLElement { constructor() { super(); fill(this.attachShadow({ mode: "open" }), "made"); } });
define("x-slotted", class extends HTMLElement { constructor() { super(); const root = this.attachShadow({ mode: "open" }); root.innerHTML = "<slot></slot><div></div>"; root.querySelector("slot").onslotchange = () => { fill(root.querySelector("div"), "slotted"); }; } });
if (globalThis.watching == null) { globalThis.watching = new MutationObserver(() => { const found = document.querySelector("#watched"); if (found?.childNodes.length === 0) fill(found, "watched"); }); watching.observe(document, { childList: true, subtree: true }); }`;
const ELEMENTS_PAGE = `<!doctype html><html><head><script>${ELEMENTS}</script></head>
<body><x-connected></x-connected><x-changed value="1"></x-changed><x-made></x-made><x-slotted>Text</x-slotted><div id="watched"></div>
<img src="/picture.png" onerror="fill(this.nextElementSibling, 'failed')"><div></div></body></html>`;
const requests: Array<string> = [];
const server = createServer((request, response) => {
  const { pathname, searchParams } = new URL(
    request.url ?? "/",
    "http://localhost",
  );
  if (pathname.endsWith(".png")) {
    requests.push(pathname);
    response.statusCode = 404;
    response.end();
    return;
  }
  response.setHeader("content-type", "text/html");
  if (pathname === "/elements") {
    response.end(ELEMENTS_PAGE);
    return;
  }
  const header = searchParams.get("header") ?? "";
  if (header !== "") response.setHeader(CSP, header);
  const meta = searchParams.get("meta") ?? "";
  const policy =
    meta === "" ? "" : `<meta http-equiv="${CSP}" content="${meta}">`;
  response.end(
    pathname === "/blank"
      ? "<!doctype html><body></body>"
      : `<!doctype html><html style="--root: set" onclick="${mark("html")}"><head>${policy}<title>Page</title></head>
<body onclick="${mark("body")}"><img src="/picture.png" onerror="${mark("error")}"><button onclick="${mark("click")}">Button</button>
<details open ontoggle="${mark("toggle")}"><summary>Summary</summary></details><p style="color: rgb(1, 2, 3)">Text</p>
<script>${mark("script")}</script></body></html>`,
  );
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
  server.closeAllConnections();
  server.close();
});

type Seen = { marks: Array<string>; color: string; root: string };

function press(isFramed: boolean): void {
  const shown = isFramed
    ? document.querySelector("iframe")?.contentDocument
    : document;
  shown?.querySelector("button")?.click();
}

function read(isFramed: boolean): Seen {
  const shown = isFramed
    ? document.querySelector("iframe")?.contentDocument
    : document;
  const { marks = [] } = globalThis as { marks?: Array<string> };
  const text = shown?.querySelector("p");
  return {
    marks: marks.toSorted(),
    color: text == null ? "" : getComputedStyle(text).color,
    root:
      shown == null
        ? ""
        : getComputedStyle(shown.documentElement).getPropertyValue("--root"),
  };
}

function addFrame(address: string): void {
  const frame = document.createElement("iframe");
  frame.src = address;
  document.body.append(frame);
}

const wait = async (time = 400): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, time);
  });

const POLICIES = [
  "",
  "script-src 'self'",
  "script-src 'nonce-other'",
  "script-src 'unsafe-inline'",
  `script-src 'unsafe-hashes' ${HASH}`,
  "img-src 'none'",
  "style-src 'none'",
  "default-src 'none'",
];
const CASES = [
  ...POLICIES.flatMap((policy) => [
    { header: policy, meta: "" },
    { header: "", meta: policy },
  ]),
  { header: "sandbox allow-same-origin", meta: "" },
  { header: "sandbox allow-same-origin allow-scripts", meta: "" },
].slice(1);

it.for(CASES)(
  "holds a page's markup to the header '$header' and the meta '$meta' as Chromium does",
  async (policies) => {
    const address = `${origin}/page?${new URLSearchParams(policies).toString()}`;
    const page = await browser.newPage(inject("phone").context);
    const observe = async (
      isFramed: boolean,
    ): Promise<[Seen, Array<string>]> => {
      requests.length = 0;
      await page.goto(isFramed ? `${origin}/blank` : address);
      if (isFramed) await page.evaluate(addFrame, address);
      await wait();
      await page.evaluate(press, isFramed);
      await wait(50);
      return [await page.evaluate(read, isFramed), requests.splice(0)];
    };
    const run = async (
      isFramed: boolean,
    ): Promise<[Seen, Array<string>] | string> => {
      Reflect.deleteProperty(globalThis, "marks");
      const loads: Array<string> = [];
      const app = launch(Counter, {
        url: `${origin}/blank`,
        images: (src) => {
          loads.push(new URL(src, origin).pathname);
          return null;
        },
      });
      const settling = setInterval(() => {
        app.settle();
      }, 5);
      try {
        const verdict = await loadAppPage(new URL(address), fetch);
        if (verdict.kind !== "engine") return verdict.kind;
        if (isFramed) addFrame(address);
        else showPage(verdict, () => null);
        await wait();
        press(isFramed);
        await wait(50);
        return [read(isFramed), loads];
      } finally {
        showPage({ markup: "", policies: [], sandbox: null }, () => null);
        clearInterval(settling);
        await app.destroy();
      }
    };
    expect(await run(false)).toEqual(await observe(false));
    const [framed] = await observe(true);
    const [seen] = await run(true);
    expect(seen).toEqual({
      ...framed,
      marks: framed.marks.filter((name) => name !== "error"),
    });
    await page.close();
  },
);

async function insert(): Promise<Array<Array<string>>> {
  const button = (name: string): string =>
    `<button style="color: rgb(1, 2, 3)" onclick="(globalThis.marks ??= []).push('${name}')">${name}</button>`;
  const template = document.createElement("template");
  template.innerHTML = button("template");
  const inert = document.implementation.createHTMLDocument("");
  inert.body.innerHTML = button("created");
  const holder = document.createElement("div");
  holder.innerHTML = button("inner");
  const made = document.createElement("button");
  made.setAttribute("onclick", "(globalThis.marks ??= []).push('attribute')");
  const nodes: Array<Node | null> = [
    template.content.cloneNode(true),
    document.importNode(template.content, true),
    template.content.firstChild,
    new DOMParser().parseFromString(button("parsed"), "text/html").body
      .firstChild,
    inert.body.firstChild,
    holder.firstChild,
    made,
  ];
  for (const node of nodes) if (node != null) document.body.append(node);
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  const buttons = document.querySelectorAll<HTMLElement>(
    "body > button[onclick]",
  );
  const colors = Array.from(
    buttons,
    (element) => `${element.textContent} ${getComputedStyle(element).color}`,
  );
  for (const element of buttons) element.click();
  return [(globalThis as { marks?: Array<string> }).marks ?? [], colors];
}

it.for(["", "script-src 'self'"])(
  "holds markup from other documents to the page's policy '%s' as Chromium does",
  async (policy) => {
    const page = await browser.newPage(inject("phone").context);
    await page.goto(
      `${origin}/blank?${new URLSearchParams({ header: policy }).toString()}`,
    );
    const expected = await page.evaluate(insert);
    await page.close();
    Reflect.deleteProperty(globalThis, "marks");
    const app = launch(Counter, {
      url: `${origin}/blank`,
      ...(policy !== "" && { contentSecurityPolicy: policy }),
    });
    try {
      expect(await insert()).toEqual(expected);
    } finally {
      await app.destroy();
    }
  },
);

function marksOf(): Array<string> {
  const { marks = [] } = globalThis as { marks?: Array<string> };
  return [...new Set(marks)].toSorted();
}

it("never runs a script that page code sets as markup while a page is built, as Chromium doesn't", async () => {
  const page = await browser.newPage(inject("phone").context);
  await page.goto(`${origin}/elements`);
  await wait();
  const expected = await page.evaluate(marksOf);
  await page.close();
  expect(expected).toEqual([
    "changed",
    "connected",
    "failed",
    "made",
    "slotted",
    "watched",
  ]);
  const app = launch(Counter, { url: `${origin}/blank`, images: () => null });
  const settling = setInterval(() => {
    app.settle();
  }, 5);
  try {
    const verdict = await loadAppPage(new URL(`${origin}/elements`), fetch);
    if (verdict.kind !== "engine") throw new Error(verdict.kind);
    for (const elements of ["upgraded", "already defined"]) {
      Reflect.deleteProperty(globalThis, "marks");
      showPage(verdict, () => null);
      await wait();
      expect([elements, marksOf()]).toEqual([elements, expected]);
    }
  } finally {
    showPage({ markup: "", policies: [], sandbox: null }, () => null);
    clearInterval(settling);
    await app.destroy();
  }
});

it("gives the scripts it replaces the nonce their page's policy allowed, and never a refused one", async () => {
  const markup = ["own", "other", ""]
    .map((nonce) => `<script nonce="${nonce}">${nonce} script</script>`)
    .join("");
  const app = launch(Counter, { url: `${origin}/blank` });
  const nonces: Array<string> = [];
  try {
    const verdict = await loadAppPage(
      new URL(
        `${origin}/page?${new URLSearchParams({ header: "script-src 'nonce-own'" }).toString()}`,
      ),
      fetch,
    );
    if (verdict.kind !== "engine") throw new Error(verdict.kind);
    const asked: Array<string | null> = [];
    showPage({ ...verdict, markup }, (script) => {
      asked.push(script.textContent);
      return (nonce) => nonces.push(nonce);
    });
    expect(asked).toEqual(["own script", "other script", " script"]);
    expect(nonces).toEqual(["own"]);
  } finally {
    await app.destroy();
  }
});
