import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const URL_ = "https://app.test/";
const browser = await chromium.connect(inject("chromium"));
const context = await browser.newContext(PHONE);
const page = await context.newPage();
await page.route("https://app.test/**", async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(URL_);

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;

afterAll(async () => {
  await browser.close();
});

const CONTAINERS = {
  "a block": "",
  "a flex row": "#from { display: flex } #from > * { flex: 1 }",
  "a flex column": "#from { display: flex; flex-direction: column; gap: 3px }",
  "a grid": "#from { display: grid; grid-template-columns: auto auto }",
  "an inline block": "#from { display: inline-block }",
  "a table": "#from { display: table } #from > * { display: table-row }",
  columns: "#from { columns: 2 }",
  "a scroller": "#from { height: 25px; overflow: auto }",
  "a container of floats":
    "#from { display: flow-root } #from > * { float: left }",
  "a container of positioned boxes":
    "#from { position: relative; height: 30px; overflow: auto } #box { position: absolute; top: 60px; z-index: -1 }",
  "a container with collapsing margins": "#from > * { margin: 7px 0 }",
  "a container named by :has()":
    "#from:has(#box) { padding: 9px } #from:has(> i:last-child) { margin-left: 4px }",
} as const;

const CSS = `
  body { margin: 0; font-size: 0; line-height: 0 }
  #root * { box-sizing: border-box }
  #root i { display: block; width: 30px; height: 10px }
  #box { width: 50px; height: 20px } #box b { display: block; height: 6px }
  #from:empty { height: 13px } #to:empty { height: 11px }
  #from > :first-child { border-top: 2px solid } #from > :last-child { border-bottom: 3px solid }
  #from > :nth-child(2) { padding-left: 5px }
  i + #box { width: 60px } #box + i { width: 70px }
`;

const HTML = `
  <div id=from><i id=one style="height: auto; min-height: 10px"></i><div id=box><b></b></div><i id=two></i></div>
  <div id=to><i id=three></i></div>
  <div id=hidden style="display: none"></div>
  <template id=template></template>
  <div id=closed></div>
  <div id=open><i id=light></i></div>
`.replaceAll(/>\s+</g, "><");

const MOVES = {
  "to another parent": "to.append(box)",
  "before a node of another parent": "three.before(box)",
  "into a node that was beside it": "one.append(box)",
  "to the end of its parent": "from.append(box)",
  "to the start of its parent": "from.prepend(box)",
  "to another parent with moveBefore": "to.moveBefore(box, null)",
  "to another parent and back": "to.append(box); from.append(box)",
  "to another parent and back, with a layout between":
    "to.append(box); measure(); two.before(box)",
  "into a new fragment": "document.createDocumentFragment().append(box)",
  "into a detached element": "document.createElement('div').append(box)",
  "into a template": "template.content.append(box)",
  "into a hidden element": "hidden.append(box)",
  "into a host without a slot": "closed.append(box)",
  "into a host with a slot": "open.append(box)",
  "into a shadow tree": "inner.append(box)",
  "into a shadow tree and out of it":
    "inner.append(box); measure(); to.append(box)",
  "from a slot to another parent": "to.append(light)",
  "to the place it has in its slot": "open.append(light)",
  "to the place it has in its slot with moveBefore":
    "open.moveBefore(light, null)",
  "out of its slot and back": "light.remove(); open.append(light)",
  "out of its slot and back, with a layout between":
    "to.append(light); measure(); open.append(light)",
  "before another node in its slot":
    "open.append(two); measure(); open.insertBefore(light, two)",
  "after another node in its slot":
    "open.append(two); measure(); two.after(light)",
  "with its slot":
    "inner.before(inner.firstChild); await new Promise((resolve) => setTimeout(resolve, 0)); slotted.length = 0",
  "from a slot into the shadow tree": "inner.append(light)",
  "from a slot into a host without a slot": "closed.append(light)",
  "with its siblings, through a fragment":
    "const fragment = document.createDocumentFragment(); fragment.append(...from.childNodes); to.append(fragment)",
  "with its siblings, one by one": "to.append(...from.childNodes)",
  "in place of another node": "three.replaceWith(box)",
  "with its parent": "to.append(from)",
  "out of its parent, which then moves": "to.append(box); hidden.append(from)",
} as const;

function program(css: string, move: string): string {
  return `(async () => {
    const style = document.createElement("style");
    style.textContent = ${JSON.stringify(CSS + css)};
    document.head.append(style);
    const root = document.createElement("div");
    root.id = "root";
    root.innerHTML = ${JSON.stringify(HTML)};
    document.body.append(root);
    const [from, one, box, two, to, three, hidden, template, closed, open, light] =
      ["from", "one", "box", "two", "to", "three", "hidden", "template", "closed", "open", "light"]
        .map((id) => root.querySelector("#" + id));
    closed.attachShadow({ mode: "open" }).innerHTML = "<p style='margin: 0; height: 4px'></p>";
    open.attachShadow({ mode: "open" }).innerHTML = "<div id=inner style='padding: 1px'><slot></slot></div>";
    const inner = open.shadowRoot.querySelector("div");
    const slotted = [];
    await new Promise((resolve) => setTimeout(resolve, 0));
    inner.firstChild.addEventListener("slotchange", (event) => slotted.push(event.target.assignedNodes().map((node) => node.id)));
    const walk = (node) => [node, ...[...(node.shadowRoot?.children ?? []), ...node.children].flatMap(walk)];
    const measure = () => [...new Set([...walk(root), box, light])].map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [element.id || element.localName, ...[x, y, width, height].map((side) => Math.round(side * 8) / 8), element.scrollHeight, element.offsetParent?.id ?? null].join(" ");
    });
    const lines = [measure()];
    globalThis.draw?.();
    ${move};
    lines.push(measure());
    await new Promise((resolve) => setTimeout(resolve, 0));
    lines.push(slotted);
    root.append(document.createElement("i"));
    lines.push(measure());
    return JSON.stringify(lines);
  })()`;
}

type Core = { render: () => unknown };

async function compare(source: string): Promise<void> {
  await page.goto(URL_);
  const expected = JSON.parse(String(await page.evaluate(source))) as unknown;
  const app = launch(() => {}, { url: URL_ });
  const draw = (): unknown => {
    app.settle();
    return JSON.parse(
      JSON.stringify([(Reflect.get(app, "core") as Core).render(), app.a11y()]),
      (_, value: unknown) =>
        typeof value === "number" && value >= 2 ** 31 ? "anonymous" : value,
    );
  };
  Reflect.set(globalThis, "draw", draw);
  try {
    expect(JSON.parse(String(await evaluate(source)))).toEqual(expected);
    const moved = draw();
    const nodes = [...document.body.childNodes];
    document.body.replaceChildren();
    draw();
    document.body.append(...nodes);
    expect(moved).toEqual(draw());
  } finally {
    Reflect.deleteProperty(globalThis, "draw");
    document.head.replaceChildren();
    await app.destroy();
  }
}

describe.for(Object.entries(CONTAINERS))("out of %s", ([, css]) => {
  it.for(Object.entries(MOVES))(
    "moves an element %s as Chromium does",
    async ([, move]) => {
      await compare(program(css, move));
    },
  );
});

const LEFTOVERS: ReadonlyArray<
  readonly [name: string, html: string, code: string]
> = [
  [
    ":empty",
    "<style>#from:empty { height: 13px }</style><div id=from><b id=moved></b></div><div id=to></div>",
    "to.append(moved); return from.offsetHeight",
  ],
  [
    ":empty in a shadow tree's host",
    "<style>#from:empty { height: 13px }</style><div id=from><b id=moved></b></div><div id=to></div>",
    "from.attachShadow({ mode: 'open' }).innerHTML = '<slot></slot>'; from.offsetHeight; to.append(moved); return from.offsetHeight",
  ],
  [
    "dir=auto",
    "<div id=from dir=auto><b id=moved>\u{5D0}</b><i>a</i></div><div id=to></div>",
    "const before = getComputedStyle(from).direction; to.append(moved); return [before, getComputedStyle(from).direction]",
  ],
  [
    "the default button of a form",
    "<style>button:default { width: 77px } button { width: 33px }</style><form id=from><button id=moved></button><button id=next></button></form><div id=to></div>",
    "const before = next.offsetWidth; to.append(moved); return [before, next.offsetWidth, moved.offsetWidth]",
  ],
  [
    "the scroll offset of its parent",
    "<div id=from style='height: 50px; overflow: auto'><b id=moved style='display: block; height: 400px'></b><i style='display: block; height: 70px'></i></div><div id=to></div>",
    "from.scrollTop = 300; const before = from.scrollTop; to.append(moved); return [before, from.scrollTop, from.scrollHeight]",
  ],
  [
    "the list it was in",
    "<ul id=from><li>1</li><li id=moved>2</li><li>3</li></ul><ol id=to><li>4</li></ol>",
    "to.append(moved); return null",
  ],
  [
    "counters",
    "<style>div { counter-reset: n } b { counter-increment: n } b::before { content: counter(n) }</style><div id=from><b id=moved></b><b></b><b></b></div><div id=to><b></b></div>",
    "to.prepend(moved); return null",
  ],
  [
    "the stack of its parent",
    "<style>div { position: relative; height: 20px } b { position: absolute; width: 9px; height: 9px; background: red }</style><div id=from style='z-index: 1'><b id=moved style='z-index: -1'></b><b style='z-index: 2'></b><b></b></div><div id=to><b></b></div>",
    "to.append(moved); return null",
  ],
  [
    "the options of a select",
    "<select id=from><option id=moved>a long first option</option><option>b</option></select><select id=to><option>c</option></select>",
    "to.append(moved); return [from.value, to.value, from.length, to.length]",
  ],
  [
    "the text of a textarea",
    "<textarea id=from></textarea><div id=to></div>",
    "const text = new Text('typed'); from.append(text); from.offsetWidth; to.append(text); return from.value",
  ],
  [
    "the only sibling of an inline block",
    "<style>span { display: inline-block; width: 9px; height: 9px }</style><div id=from><b id=moved></b><span></span></div><div id=to></div>",
    "to.append(moved); return null",
  ],
  [
    "a details element",
    "<details id=from open><summary id=moved>first</summary><summary>second</summary></details><div id=to></div>",
    "to.append(moved); return null",
  ],
  [
    "a label",
    "<label id=from><input type=checkbox><b id=moved>text</b></label><div id=to></div>",
    "to.append(moved); return null",
  ],
  [
    "an SVG",
    "<svg id=from width=20 height=20><rect id=moved width=9 height=9 /></svg><svg id=to width=20 height=20></svg>",
    "to.append(moved); return null",
  ],
];

it.for(LEFTOVERS)("leaves nothing behind in %s", async ([, html, code]) => {
  await compare(`(async () => {
    document.body.innerHTML = ${JSON.stringify(html)};
    const [from, to, moved, next] = ["from", "to", "moved", "next"].map((id) => document.querySelector("#" + id));
    from.getBoundingClientRect();
    globalThis.draw?.();
    return JSON.stringify((() => { ${code} })() ?? null);
  })()`);
});

it("moves elements around and then attaches a shadow root as Chromium does", async () => {
  await compare(`(async () => {
    const [span, box, four, button, li] = ["span", "div", "div", "button", "li"].map((tag) => document.createElement(tag));
    const steps = [
      () => document.body.append(span),
      () => span.append(box),
      () => box.append(four),
      () => span.append(button),
      () => document.body.append(li),
      () => button.append(four),
      () => box.append(button),
      () => { box.attachShadow({ mode: "open" }).innerHTML = "<div><slot></slot></div>"; },
    ];
    for (const step of steps) {
      step();
      document.body.getBoundingClientRect();
      globalThis.draw?.();
    }
    return JSON.stringify([four.isConnected, button.assignedSlot != null]);
  })()`);
});
