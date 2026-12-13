import { printing } from "@nativium/core/internal/headless";
import { elementById, flush } from "@nativium/core/internal/renderer";
import { render } from "@nativium/svelte/headless";
import { Buffer } from "node:buffer";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { ahem } from "#ahem";
import Empty from "./Empty.svelte";

type Word = [page: number, text: string, x: number, y: number];

const { context: PHONE, meta: META } = inject("phone");
const browser = await chromium.connect(inject("chromium"));
const tab = await browser.newPage(PHONE);
const FONT = Buffer.from(ahem()).toString("base64");
const BASE = "html { font: 10px/1 Ahem; }";
const PX = 4 / 3;
const round = (value: number): number => Math.round(value * 4) / 4;
const byPosition = (a: Word, b: Word): number =>
  a[0] - b[0] || a[3] - b[3] || a[2] - b[2];

afterAll(async () => {
  await browser.close();
});

async function chromiumWords(
  css: string,
  body: string,
  paper: { width: number; height: number; margin: number },
): Promise<Array<Word>> {
  await tab.setContent(
    `<!doctype html><html><head>${META}<style>@font-face { font-family: Ahem; src: url(data:font/ttf;base64,${FONT}); } ${BASE} ${css}</style></head><body>${body}</body></html>`,
  );
  await tab.evaluate("document.fonts.ready");
  const margin = `${paper.margin}px`;
  const pdf = await tab.pdf({
    width: `${paper.width}px`,
    height: `${paper.height}px`,
    margin: { top: margin, right: margin, bottom: margin, left: margin },
    preferCSSPageSize: true,
  });
  const document = await getDocument({ data: new Uint8Array(pdf) }).promise;
  const words: Array<Word> = [];
  for (let index = 1; index <= document.numPages; index++) {
    const page = await document.getPage(index);
    const height = (page.view[3] ?? 0) * PX;
    const content = await page.getTextContent();
    for (const item of content.items) {
      if (!("str" in item) || item.str.trim() === "") continue;
      const transform = item.transform as Array<number>;
      const size = transform[3] ?? 0;
      const x = transform[4] ?? 0;
      const y = transform[5] ?? 0;
      words.push([
        index - 1,
        item.str,
        round(x * PX),
        round(height - y * PX - 0.8 * size * PX),
      ]);
    }
  }
  return words.toSorted(byPosition);
}

function textWords(
  node: Node,
  pages: Array<Array<number>>,
  isRepeated: boolean,
): Array<Word> {
  const words: Array<Word> = [];
  const tops = pages.map((page) => page[0] ?? 0);
  const text = node.textContent ?? "";
  for (const match of text.matchAll(/\S+/g)) {
    const range = document.createRange();
    range.setStart(node, match.index);
    range.setEnd(node, match.index + match[0].length);
    const [rect] = range.getClientRects();
    if (rect == null) continue;
    const page = tops.findLastIndex((top) => top <= rect.top);
    const x = rect.left - (pages[page]?.[6] ?? 0);
    const y = rect.top - (tops[page] ?? 0) - (pages[page]?.[3] ?? 0);
    for (const [index, sheet] of pages.entries())
      if (index === page || isRepeated)
        words.push([
          index,
          match[0],
          round(x + (sheet[6] ?? 0)),
          round(y + (sheet[3] ?? 0)),
        ]);
  }
  return words;
}

async function nativeWords(
  css: string,
  body: string,
  paper: { width: number; height: number; margin: number },
): Promise<Array<Word>> {
  const app = render(Empty);
  const style = document.createElement("style");
  style.textContent = `${BASE} ${css}`;
  document.head.append(style);
  document.body.innerHTML = body;
  const words: Array<Word> = [];
  printing.paper = {
    width: paper.width,
    height: paper.height,
    margins: [paper.margin, paper.margin, paper.margin, paper.margin],
  };
  printing.inspect = (geometry, repeats) => {
    const pages = Array.from({ length: geometry.length / 7 }, (_, index) =>
      geometry.slice(index * 7, index * 7 + 7),
    );
    const repeated = new Set<unknown>(repeats.map((id) => elementById(id)));
    const walker = document.createTreeWalker(document.body, 4);
    for (let node = walker.nextNode(); node != null; node = walker.nextNode()) {
      let isRepeated = false;
      for (
        let parent = node.parentNode;
        parent != null;
        parent = parent.parentNode
      )
        if (repeated.has(parent)) isRepeated = true;
      words.push(...textWords(node, pages, isRepeated));
    }
  };
  try {
    flush();
    const printed = new Promise((resolve) => {
      addEventListener("afterprint", resolve, { once: true });
    });
    print();
    await printed;
  } finally {
    printing.inspect = null;
    style.remove();
    await app.destroy();
  }
  return words.toSorted(byPosition);
}

const SCENARIOS: Record<
  string,
  [
    css: string,
    body: string,
    paper?: { width: number; height: number; margin: number },
  ]
> = {
  media: [
    "@media print { .screen { display: none } } @media screen { .print { display: none } }",
    "<div class=screen>SCREEN</div><div class=print>PRINT</div>",
  ],
  pageMargins: [
    "@page { margin: 20px 10px 30px 40px }",
    "<div>ONE</div><div>TWO</div>",
  ],
  flow: [
    "div { height: 150px } p { margin: 0 }",
    "<div>A</div><div>B</div><div>C</div><p>D x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x x</p><div>E</div>",
  ],
  forced: [
    ".b { break-before: page } .a { break-after: page }",
    "<div>A</div><div class=a>B</div><div>C</div><div class=b>D</div><div>E</div>",
  ],
  pageSize: [
    "@page { size: 300px 200px; margin: 10px }",
    "<div style='height: 170px'>A</div><div>B</div>",
  ],
  pageSelectors: [
    "@page { margin: 15px } @page :first { margin-top: 50px } @page :left { margin-left: 30px } @page :right { margin-left: 5px } div { height: 300px }",
    "<div>A</div><div>B</div><div>C</div><div>D</div>",
  ],
  pageMedia: [
    "@media screen { @page { margin: 50px } } @media print { @page { margin-left: 20px } }",
    "<div>A</div>",
  ],
  pageUnits: ["@page { size: a6; margin: 1em 5% 2mm 0.25in }", "<div>A</div>"],
  landscape: [
    "@page { size: a5 landscape; margin: 15px }",
    "<div style='height: 600px'>A</div><div>B</div>",
  ],
  avoid: [
    "div { height: 150px } .keep { break-inside: avoid; height: auto } .keep p { height: 60px; margin: 0 }",
    "<div>A</div><div>B</div><div class=keep><p>K1</p><p>K2</p></div>",
  ],
  lines: [
    "div { height: 362px } p { margin: 0; orphans: 3; widows: 3 }",
    "<div>A</div><p>L1<br>L2<br>L3<br>L4<br>L5<br>L6<br>L7</p>",
  ],
  viewportUnits: [
    "html, body { margin: 0 } .a { height: 50vh } .b { height: 100% }",
    "<div class=a>A</div><div>B</div>",
  ],
  widthQuery: [
    "@media (min-width: 380px) { .wide { display: none } } @media (max-width: 379px) { .narrow { display: none } }",
    "<div class=wide>WIDE</div><div class=narrow>NARROW</div>",
  ],
  borders: [
    "@page { margin: 15px } .box { border: 5px solid; padding: 7px; } .box div { height: 300px }",
    "<div>A</div><div class=box><div>B</div><div>C</div></div><div>D</div>",
  ],
  positioned: [
    "@page { margin: 15px } .abs { position: absolute; top: 500px; left: 30px } .fix { position: fixed; top: 10px; right: 10px }",
    "<div class=abs>ABS</div><div class=fix>FIX</div><div style='height: 900px'>A</div>",
  ],
};

for (const [name, [css, body, paper]] of Object.entries(SCENARIOS)) {
  it(`paginates ${name} as Chromium prints it`, async () => {
    const sheet = paper ?? { width: 390, height: 400, margin: 0 };
    const expected = await chromiumWords(css, body, sheet);
    expect(expected.length).toBeGreaterThan(0);
    expect(await nativeWords(css, body, sheet)).toEqual(expected);
  });
}

async function events(): Promise<Array<string>> {
  const log: Array<string> = [];
  const frame = document.createElement("iframe");
  frame.srcdoc = "<iframe srcdoc='inner'></iframe>";
  const loaded = new Promise((resolve) => {
    frame.addEventListener("load", resolve, { once: true });
  });
  document.body.append(frame);
  await loaded;
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  const outer = frame.contentWindow;
  const inner = outer?.frames[0];
  for (const [name, target] of [
    ["top", globalThis],
    ["outer", outer],
    ["inner", inner],
  ] as const)
    for (const type of ["beforeprint", "afterprint"]) {
      target?.addEventListener(type, (event) => {
        log.push(
          `${name} ${type} ${event.constructor.name} ${event.isTrusted} ${event.bubbles} ${event.cancelable}`,
        );
        queueMicrotask(() => {
          log.push(`${name} ${type} microtask`);
        });
      });
      Reflect.set(target ?? {}, `on${type}`, () => {
        log.push(`${name} on${type}`);
      });
    }
  const printed = async (target: EventTarget | null): Promise<unknown> =>
    new Promise((resolve) => {
      target?.addEventListener("afterprint", resolve, { once: true });
    });
  log.push(`print ${print.name} ${print.length}`);
  const top = printed(globalThis);
  print();
  log.push("returned");
  await top;
  const framed = printed(outer);
  outer?.print();
  log.push("returned");
  await framed;
  await Promise.resolve();
  frame.remove();
  return log;
}

function withoutReturns(log: Array<string>): Array<string> {
  return log.filter(
    (line) => line !== "returned" && !line.endsWith(" microtask"),
  );
}

it("fires beforeprint and afterprint in each window as Chromium does", async () => {
  const expected = await tab.evaluate(events);
  const app = render(Empty);
  try {
    const log = await events();
    expect(withoutReturns(log)).toEqual(withoutReturns(expected));
    expect(log.indexOf("returned")).toBeLessThan(
      log.indexOf("top beforeprint Event true false false"),
    );
  } finally {
    await app.destroy();
  }
});
