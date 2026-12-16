import {
  internals,
  nodeIdOf,
  printing,
} from "@nativium/core/internal/headless";
import { elementById, flush } from "@nativium/core/internal/renderer";
import { render } from "@nativium/svelte/headless";
import { Buffer } from "node:buffer";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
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
  script: () => void = () => {},
): Promise<Array<Word>> {
  await tab.setContent(
    `<!doctype html><html><head>${META}<style>@font-face { font-family: Ahem; src: url(data:font/ttf;base64,${FONT}); } ${BASE} ${css}</style></head><body>${body}</body></html>`,
  );
  await tab.evaluate("document.fonts.ready");
  await tab.evaluate(script);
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
    const range = (node.ownerDocument ?? document).createRange();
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
  isFramed = false,
  script: () => void = () => {},
): Promise<Array<Word>> {
  const app = render(Empty);
  const style = document.createElement("style");
  const frame = document.createElement("iframe");
  if (isFramed) {
    frame.srcdoc = `<!doctype html><style>${BASE} ${css}</style>${body}`;
    const loaded = new Promise((resolve) => {
      frame.addEventListener("load", resolve, { once: true });
    });
    document.body.append(frame);
    await loaded;
  } else {
    style.textContent = `${BASE} ${css}`;
    document.head.append(style);
    document.body.innerHTML = body;
  }
  const target = frame.contentDocument ?? document;
  const view = frame.contentWindow ?? globalThis;
  script();
  const words: Array<Word> = [];
  const widths: Array<number> = [];
  printing.paper = {
    width: paper.width,
    height: paper.height,
    margins: [paper.margin, paper.margin, paper.margin, paper.margin],
  };
  printing.inspect = (geometry, repeats, _root, margins) => {
    let end = NaN;
    const pieces = margins.flatMap((margin) =>
      [...margin.text.matchAll(/\S+/g)].map((match) => ({
        ...margin,
        text: match[0],
        x: margin.x + match.index * margin.size,
      })),
    );
    const ordered = pieces.toSorted(
      (a, b) => a.page - b.page || a.baseline - b.baseline || a.x - b.x,
    );
    for (const piece of ordered) {
      const word: Word = [
        piece.page,
        piece.text,
        round(piece.x),
        round(piece.baseline - 0.8 * piece.size),
      ];
      const last = words.at(-1);
      if (
        last?.[0] === word[0] &&
        last[3] === word[3] &&
        Math.abs(end - piece.x) < 0.5
      )
        last[1] += piece.text;
      else words.push(word);
      end = piece.x + piece.text.length * piece.size;
    }
    const pages = Array.from({ length: geometry.length / 7 }, (_, index) =>
      geometry.slice(index * 7, index * 7 + 7),
    );
    widths.push(...pages.map((page) => page[1] ?? 0));
    const repeated = new Set<unknown>(repeats.map((id) => elementById(id)));
    const walker = target.createTreeWalker(target.body, 4);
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
      view.addEventListener("afterprint", resolve, { once: true });
    });
    view.print();
    await printed;
  } finally {
    printing.inspect = null;
    style.remove();
    frame.remove();
    await app.destroy();
  }
  return words
    .filter(([page, , x]) => x < (widths[page] ?? Infinity))
    .toSorted(byPosition);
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
  legacyBreaks: [
    ".b { page-break-before: always } .a { page-break-after: always }",
    "<div>A</div><div class=a>B</div><div>C</div><div class=b>D</div><div>E</div>",
  ],
  marginBoxes: [
    '@page { margin: 40px; @top-left { content: "TL" } @top-center { content: "TC" } @bottom-right { content: counter(page) "/" counter(pages) } @left-middle { content: "LM" } @top-left-corner { content: "C" } @right-bottom { content: "RB" } @bottom-left { content: counter(page, upper-roman) } } div { height: 300px }',
    "<div>A</div><div>B</div>",
    { width: 384, height: 400, margin: 0 },
  ],
  marginAlign: [
    '@page { margin: 50px; font-size: 20px; @top-right { content: "TR"; text-align: left; vertical-align: top; font-size: 10px } @top-center { content: "" } @bottom-left { content: "BL"; vertical-align: bottom } @bottom-right { content: "BR"; line-height: 2 } @right-middle { content: "RM"; text-align: right } }',
    "<div>A</div>",
    { width: 384, height: 400, margin: 0 },
  ],
  marginSelectors: [
    '@page { margin: 30px; @top-center { content: "ALL" } } @page :first { @top-center { content: "FIRST" } } @page :left { @bottom-center { content: "LEFT" } } @page :right { @bottom-center { content: "RIGHT" } } div { height: 300px }',
    "<div>A</div><div>B</div><div>C</div>",
    { width: 384, height: 400, margin: 0 },
  ],
  namedPages: [
    '@page { margin: 20px } @page tall { size: 384px 600px; margin-top: 60px; @top-center { content: "TALL " counter(page) } } @page short { size: 384px 200px } @page short:first { margin-top: 5px } .t { page: tall } .s { page: short } div { height: 150px } section div { height: 40px }',
    "<div>A</div><div class=t>B</div><section class=t><div>C</div></section><section><div class=s>D</div><div class=s>E</div><div>F</div></section><div class=s>G</div><div>H</div>",
    { width: 384, height: 400, margin: 0 },
  ],
  namedFirst: [
    '@page { margin: 20px } @page cover { margin-top: 100px; @bottom-center { content: "COVER" } } .c { page: cover; break-after: page } p { margin: 0 }',
    "<p class=c>A</p><p>B</p><p style='page: cover'>C</p>",
    { width: 384, height: 400, margin: 0 },
  ],
  leftRight: [
    "@page { size: 384px 100px; margin: 10px } @page :left { margin-left: 120px } p { margin: 0; text-indent: 30px; widows: 1; orphans: 1 }",
    "<p>AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ AX AY AZ BX BY BZ CX CY CZ DX DY DZ EX EY EZ FX FY FZ GX GY GZ HX HY HZ</p><p>AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ</p>",
    { width: 384, height: 100, margin: 0 },
  ],
  namedLandscape: [
    "@page { size: 384px 500px; margin: 20px } @page wide { size: 500px 384px; margin: 30px } .w { page: wide } p { margin: 10px 0 }",
    "<p>AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ</p><section class=w><p>AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ AX AY AZ BX BY BZ CX CY CZ DX DY DZ EX EY EZ FX FY FZ GX GY GZ HX HY HZ</p><p>AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ</p></section><p>AX AY AZ BX BY BZ CX CY CZ DX DY DZ EX EY EZ FX FY FZ GX GY GZ HX HY HZ</p>",
    { width: 384, height: 500, margin: 0 },
  ],
  tableAcross: [
    "@page { size: 384px 100px; margin: 10px } @page :left { margin-left: 120px } table { border-spacing: 0; width: 100% } td { padding: 0 }",
    "<table><tr><td>AA</td><td>AA AA</td></tr><tr><td>BB</td><td>BB BB</td></tr><tr><td>CC</td><td>CC CC</td></tr><tr><td>DD</td><td>DD DD</td></tr><tr><td>EE</td><td>EE EE</td></tr><tr><td>FF</td><td>FF FF</td></tr><tr><td>GG</td><td>GG GG</td></tr><tr><td>HH</td><td>HH HH</td></tr><tr><td>II</td><td>II II</td></tr><tr><td>JJ</td><td>JJ JJ</td></tr><tr><td>KK</td><td>KK KK</td></tr><tr><td>LL</td><td>LL LL</td></tr><tr><td>MM</td><td>MM MM</td></tr><tr><td>NN</td><td>NN NN</td></tr><tr><td>OO</td><td>OO OO</td></tr><tr><td>PP</td><td>PP PP</td></tr><tr><td>QQ</td><td>QQ QQ</td></tr><tr><td>RR</td><td>RR RR</td></tr><tr><td>SS</td><td>SS SS</td></tr><tr><td>TT</td><td>TT TT</td></tr></table>",
    { width: 384, height: 100, margin: 0 },
  ],
  flexAcross: [
    "@page { size: 384px 100px; margin: 10px } @page :right { margin-left: 120px } .f { display: flex } .f div { flex: 1 }",
    "<div class=f><div>AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ AX AY AZ BX BY BZ CX CY CZ DX DY DZ EX EY EZ FX FY FZ GX GY GZ HX HY HZ</div><div>AX AY AZ BX BY BZ CX CY CZ DX DY DZ EX EY EZ FX FY FZ GX GY GZ HX HY HZ</div></div>",
    { width: 384, height: 100, margin: 0 },
  ],
  flexThenText: [
    "@page { size: 384px 100px; margin: 10px } @page :right { margin-left: 120px } .f { display: flex } .f div { flex: 1 } p { margin: 0 }",
    "<div class=f><div>AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ AX AY AZ</div><div>BX BY BZ</div></div><p>CX CY CZ DX DY DZ EX EY EZ FX FY FZ GX GY GZ HX HY HZ AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ</p>",
    { width: 384, height: 100, margin: 0 },
  ],
  tableRowThenText: [
    "@page { size: 384px 100px; margin: 10px } @page :right { margin-left: 120px } table { border-spacing: 0; width: 100% } td { padding: 0; vertical-align: top } td:first-child { width: 60px } p { margin: 0 }",
    "<table><tr><td>AA</td><td>BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ AX AY AZ BX BY BZ</td></tr><tr><td>CC</td><td>CC CC</td></tr></table><p>CX CY CZ DX DY DZ EX EY EZ FX FY FZ GX GY GZ HX HY HZ AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ</p>",
    { width: 384, height: 100, margin: 0 },
  ],
  positionedAcross: [
    "@page { size: 384px 100px; margin: 10px } @page :left { margin-left: 120px } .abs { position: absolute; top: 150px; left: 30px } .fix { position: fixed; top: 5px; right: 10px }",
    "<div class=abs>ABS</div><div class=fix>FIX</div><p>AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ AA BB CC DD EE FF GG HH II JJ KK LL MM NN OO PP QQ RR SS TT UU VV WW XX YY ZZ</p>",
    { width: 384, height: 100, margin: 0 },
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

for (const name of [
  "media",
  "pageMargins",
  "flow",
  "forced",
  "pageSize",
  "pageSelectors",
  "viewportUnits",
  "widthQuery",
  "positioned",
  "marginBoxes",
  "leftRight",
  "namedLandscape",
]) {
  const [css, body, paper] = SCENARIOS[name] ?? ["", ""];
  it(`paginates ${name} in a printed frame as Chromium prints the frame's document`, async () => {
    const sheet = paper ?? { width: 390, height: 400, margin: 0 };
    const expected = await chromiumWords(css, body, sheet);
    expect(expected.length).toBeGreaterThan(0);
    expect(await nativeWords(css, body, sheet, true)).toEqual(expected);
  });
}

function editMargins(): void {
  const page = [...document.styleSheets]
    .flatMap((sheet) => [...sheet.cssRules])
    .find((rule) => rule instanceof CSSPageRule);
  const margin = page?.cssRules[0] as
    | (CSSRule & { style: CSSStyleDeclaration })
    | undefined;
  margin?.style.setProperty("content", '"NEW"');
  page?.insertRule('@bottom-center { content: "ADDED " counter(page) }', 1);
}

it("prints margin boxes that scripts add and change as Chromium does", async () => {
  const sheet = { width: 384, height: 400, margin: 0 };
  const css = '@page { margin: 40px; @top-left { content: "OLD" } }';
  const expected = await chromiumWords(css, "<div>A</div>", sheet, editMargins);
  expect(expected.map((word) => word[1])).toContain("ADDED");
  expect(
    await nativeWords(css, "<div>A</div>", sheet, false, editMargins),
  ).toEqual(expected);
});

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

const COLOR_CSS =
  "body { margin: 0; background: rgb(0, 255, 0) } div { height: 20px; margin: 4px 0 }";
const COLOR_BODY = [
  "<div id=a style='background: rgb(255, 0, 0)'></div>",
  "<div id=b style='background: rgb(0, 0, 255); print-color-adjust: exact'></div>",
  "<div id=c style='background: linear-gradient(red, blue)'></div>",
  "<div id=d style='color: rgb(250, 250, 250); background: black'>D</div>",
  "<div id=e style='color: rgb(200, 200, 0)'>E</div>",
  "<section style='-webkit-print-color-adjust: exact'><div id=f style='color: white; background: rgb(1, 2, 3)'>F</div></section>",
  "<div id=g style='color: rgb(200, 180, 190)'>G</div>",
  "<div id=h style='color: white'>H</div>",
].join("");

type Matrix = [number, number, number, number, number, number];

function times(outer: Matrix, inner: Matrix): Matrix {
  const [a, b, c, d, e, f] = outer;
  const [p, q, r, s, t, u] = inner;
  return [
    a * p + c * q,
    b * p + d * q,
    a * r + c * s,
    b * r + d * s,
    a * t + c * u + e,
    b * t + d * u + f,
  ];
}

function boxPoints(): Array<[string, number, number]> {
  return [...document.querySelectorAll("div")].map((element) => {
    const rect = element.getBoundingClientRect();
    return [element.id, rect.right - 3, (rect.top + rect.bottom) / 2];
  });
}

async function chromiumColors(): Promise<Array<string>> {
  await tab.setContent(
    `<!doctype html><html><head>${META}<style>@font-face { font-family: Ahem; src: url(data:font/ttf;base64,${FONT}); } ${BASE} ${COLOR_CSS}</style></head><body>${COLOR_BODY}</body></html>`,
  );
  await tab.evaluate("document.fonts.ready");
  const points = await tab.evaluate(boxPoints);
  const pdf = await tab.pdf({ width: "390px", height: "400px" });
  const parsed = await getDocument({ data: new Uint8Array(pdf) }).promise;
  const page = await parsed.getPage(1);
  const height = page.view[3] ?? 0;
  const { fnArray, argsArray } = await page.getOperatorList();
  const fills: Array<[Array<number>, string]> = [];
  const texts = new Map<string, string>();
  const stack: Array<[Matrix, string]> = [];
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  let fill = "#000000";
  for (const [index, op] of fnArray.entries()) {
    const args = argsArray[index] as Array<unknown>;
    switch (op) {
      case OPS.save: {
        stack.push([matrix, fill]);
        continue;
      }
      case OPS.restore: {
        [matrix, fill] = stack.pop() ?? [matrix, fill];
        continue;
      }
      case OPS.transform: {
        matrix = times(matrix, args as Matrix);
        continue;
      }
      case OPS.setFillRGBColor: {
        fill = String(args[0]);
        continue;
      }
      case OPS.showText: {
        const glyphs = args[0] as Array<{ unicode: string }>;
        for (const glyph of glyphs) texts.set(glyph.unicode, fill);
        continue;
      }
    }
    if (
      op !== OPS.constructPath ||
      (args[0] !== OPS.fill && args[0] !== OPS.eoFill)
    )
      continue;
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = args[2] as Array<number>;
    const [a, b, c, d, e, f] = matrix;
    const xs = [a * x0 + c * y0 + e, a * x1 + c * y1 + e];
    const ys = [b * x0 + d * y0 + f, b * x1 + d * y1 + f];
    fills.push([
      [
        Math.min(...xs) * PX,
        (height - Math.max(...ys)) * PX,
        Math.max(...xs) * PX,
        (height - Math.min(...ys)) * PX,
      ],
      fill,
    ]);
  }
  const out: Array<string> = [];
  for (const [id, x, y] of points) {
    const hit = fills.findLast(
      ([[left = 0, top = 0, right = 0, bottom = 0]]) =>
        left <= x && x <= right && top <= y && y <= bottom,
    );
    out.push(`${id} box ${hit?.[1] ?? "#ffffff"}`);
    const letter = id.toUpperCase();
    if (texts.has(letter)) out.push(`${id} text ${texts.get(letter)}`);
  }
  return out;
}

function hex(pixels: Uint8Array): string {
  if ((pixels[3] ?? 0) === 0) return "#ffffff";
  return `#${[...pixels.slice(0, 3)].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

async function nativeColors(): Promise<Array<string>> {
  const app = render(Empty);
  const { core } = internals(app);
  const style = document.createElement("style");
  style.textContent = `${BASE} ${COLOR_CSS}`;
  document.head.append(style);
  document.body.innerHTML = COLOR_BODY;
  const out: Array<string> = [];
  const root = nodeIdOf(document.documentElement);
  const sample = (x: number, y: number): string =>
    hex(
      core.paint(root, [Math.floor(x), Math.floor(y), 1, 1], 1)?.pixels ??
        new Uint8Array(4),
    );
  printing.paper = { width: 390, height: 400, margins: [0, 0, 0, 0] };
  printing.inspect = () => {
    for (const [id, x, y] of boxPoints()) {
      out.push(`${id} box ${sample(x, y)}`);
      const text = document.querySelector(`#${id}`)?.firstChild;
      if (text == null) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const [rect] = range.getClientRects();
      if (rect != null)
        out.push(
          `${id} text ${sample(rect.left + rect.width / 2, rect.top + rect.height / 2)}`,
        );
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
  return out;
}

it("prints backgrounds and light text as Chromium does without background graphics", async () => {
  const expected = await chromiumColors();
  expect(expected.length).toBeGreaterThan(8);
  expect(await nativeColors()).toEqual(expected);
});
