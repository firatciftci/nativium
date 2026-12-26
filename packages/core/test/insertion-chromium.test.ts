import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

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

const PRELUDE = `
  const make = (tag, id) => Object.assign(document.createElement(tag), { id });
  const doctype = document.implementation.createDocumentType("html", "", "");
  const outer = make("div", "outer");
  outer.innerHTML = '<div id=box><input id=a><p id=b>b</p><p id=c>c</p></div><div id=other><i id=d></i></div>';
  document.body.replaceChildren(outer);
  const [box, other] = outer.children;
  const [a, b, c] = box.children;
  const d = other.firstChild;
  const shadow = d.parentNode.appendChild(make("div", "host")).attachShadow({ mode: "open" });
  shadow.innerHTML = "<s id=s></s>";
  const template = document.createElement("template");
  template.innerHTML = "<u id=u></u>";
  const many = document.createDocumentFragment();
  many.append(make("b", "x"), "text", make("b", "y"));
  const range = document.createRange();
  range.setStart(box, 1);
  range.collapse(true);
  const log = [];
  const onBlur = (run) => {
    a.focus();
    a.addEventListener("blur", () => {
      log.push("blur " + (a.parentNode?.id ?? "none"));
      run();
    });
  };
  const loaded = (frame) => new Promise((resolve) => {
    if (frame.contentDocument?.readyState === "complete") setTimeout(resolve, 20);
    else frame.addEventListener("load", () => setTimeout(resolve, 20), { once: true });
  });
`;

function program(source: string): string {
  return `(async () => {
    ${PRELUDE}
    const outcome = [];
    try {
      ${source}
    } catch (error) {
      outcome.push(error.name, error.message);
    }
    outcome.push(outer.outerHTML, shadow.innerHTML, template.innerHTML, log);
    return JSON.stringify(outcome);
  })()`;
}

const REFUSED = {
  "a doctype": "doctype",
  "an attribute": "document.createAttribute('x')",
  "the document": "document",
  "another document": "document.implementation.createHTMLDocument('')",
  "an ancestor": "outer",
  "a shadow root": "shadow",
} as const;

const WAYS: ReadonlyArray<readonly [string, (node: string) => string]> = [
  ["appendChild", (node) => `box.appendChild(${node})`],
  ["insertBefore", (node) => `box.insertBefore(${node}, b)`],
  ["insertBefore a stranger", (node) => `box.insertBefore(${node}, d)`],
  ["replaceChild", (node) => `box.replaceChild(${node}, b)`],
  ["replaceChild of a stranger", (node) => `box.replaceChild(${node}, d)`],
  ["append", (node) => `box.append(${node})`],
  ["append with a sibling first", (node) => `box.append(d, ${node})`],
  ["prepend", (node) => `box.prepend(${node})`],
  ["before", (node) => `b.before(${node})`],
  ["before with a sibling first", (node) => `b.before(d, ${node})`],
  ["after", (node) => `b.after(${node})`],
  ["replaceWith", (node) => `b.replaceWith(${node})`],
  ["replaceWith with a sibling first", (node) => `b.replaceWith(d, ${node})`],
  ["replaceChildren", (node) => `box.replaceChildren(${node})`],
  [
    "replaceChildren with a sibling first",
    (node) => `box.replaceChildren(d, ${node})`,
  ],
  ["moveBefore", (node) => `box.moveBefore(${node}, b)`],
  [
    "insertAdjacentElement",
    (node) => `b.insertAdjacentElement("beforebegin", ${node})`,
  ],
  ["Range.insertNode", (node) => `range.insertNode(${node})`],
  ["Range.surroundContents", (node) => `range.surroundContents(${node})`],
  ["a shadow root's append", (node) => `shadow.append(${node})`],
  [
    "a shadow root's insertBefore",
    (node) => `shadow.insertBefore(${node}, shadow.firstChild)`,
  ],
  ["a template's append", (node) => `template.content.append(${node})`],
  ["a text node's appendChild", (node) => `b.firstChild.appendChild(${node})`],
];

const HANDLERS = {
  "removes the reference": "c.remove()",
  "moves the reference to another parent": "other.append(c)",
  "moves the reference in the same parent": "box.prepend(c)",
  "removes the next sibling": "b.remove()",
  "moves the next sibling to another parent": "other.append(b)",
  "removes the target": "box.remove()",
  "puts the target inside the node": "a.append(other); a.append(box)",
  "removes the node": "a.remove()",
  "moves the node elsewhere": "d.append(a)",
  "moves the node to the end of the target": "box.append(a)",
  "adds a node": "box.append(make('u', 'new'))",
  "empties the target": "box.textContent = ''",
} as const;

const MOVES: ReadonlyArray<readonly [string, string]> = [
  ["appendChild", "box.appendChild(a)"],
  ["appendChild elsewhere", "other.appendChild(a)"],
  ["insertBefore", "box.insertBefore(a, c)"],
  ["replaceChild with the node", "box.replaceChild(a, c)"],
  ["replaceChild of the node", "box.replaceChild(make('b', 'x'), a)"],
  ["replaceChild of its parent", "outer.replaceChild(make('b', 'x'), box)"],
  ["append of its parent", "other.append(box)"],
  ["insertBefore of its parent", "outer.insertBefore(box, null)"],
  ["append of a fragment", "other.append(many, a)"],
  ["removeChild", "box.removeChild(a)"],
  ["remove", "a.remove()"],
  ["append", "other.append(a)"],
  ["append with another", "other.append(a, make('b', 'x'))"],
  ["append after another", "other.append(b, a)"],
  ["prepend", "other.prepend(a)"],
  ["prepend after another", "other.prepend(b, a)"],
  ["before after another", "c.before(b, a)"],
  ["after after another", "c.after(b, a)"],
  ["replaceWith after another", "c.replaceWith(b, a)"],
  ["replaceChildren after another", "box.replaceChildren(b, a)"],
  ["before", "c.before(a)"],
  ["before with another", "c.before(a, make('b', 'x'))"],
  ["after", "c.after(a)"],
  ["replaceWith by the node", "c.replaceWith(a)"],
  ["replaceWith of the node", "a.replaceWith(make('b', 'x'))"],
  ["replaceWith of the node by a fragment", "a.replaceWith(many)"],
  ["replaceWith of the node by several", "a.replaceWith(b, make('b', 'x'), c)"],
  ["replaceChildren", "box.replaceChildren(make('b', 'x'))"],
  ["replaceChildren with the node", "box.replaceChildren(a)"],
  ["replaceChildren with the node and another", "box.replaceChildren(a, b)"],
  ["moveBefore", "box.moveBefore(a, c)"],
  ["insertAdjacentElement", "c.insertAdjacentElement('beforebegin', a)"],
  ["outerHTML", "a.outerHTML = '<b id=x></b>'"],
  ["innerHTML", "box.innerHTML = '<b id=x></b>'"],
  ["textContent", "box.textContent = 'text'"],
  [
    "Range.insertNode",
    "range.setStart(box, 2); range.collapse(true); range.insertNode(a)",
  ],
  ["Range.deleteContents", "range.selectNode(a); range.deleteContents()"],
  [
    "Range.surroundContents",
    "range.selectNode(a); range.surroundContents(make('b', 'x'))",
  ],
  ["a shadow root's append", "shadow.append(a)"],
  ["a template's append", "template.content.append(a)"],
];

const FRAMES: ReadonlyArray<readonly [string, string]> = [
  [
    "a removed iframe into the document it had",
    "const doc = frame.contentDocument; frame.remove(); doc.body.append(frame)",
  ],
  [
    "an iframe into its own document",
    "frame.contentDocument.body.append(frame)",
  ],
  [
    "an iframe's ancestor into its own document",
    "frame.contentDocument.body.append(other)",
  ],
  [
    "an iframe beside a focused field into its own document",
    "const field = other.appendChild(make('input', 'field')); field.focus(); frame.contentDocument.body.append(other)",
  ],
  [
    "an iframe before a node in its own document",
    "const inner = frame.contentDocument.body.appendChild(make('p', 'p')); inner.before(frame)",
  ],
  [
    "an iframe with moveBefore into its own document",
    "frame.contentDocument.body.moveBefore(frame, null)",
  ],
  [
    "an iframe as its own document's root",
    "const doc = frame.contentDocument; doc.documentElement.remove(); doc.append(frame)",
  ],
  [
    "an iframe into a nested frame's document",
    "const nested = make('iframe', 'nested'); frame.contentDocument.body.append(nested); await loaded(nested); nested.contentDocument.body.append(frame)",
  ],
];

async function compare(source: string): Promise<void> {
  const expected = JSON.parse(
    String(await page.evaluate(program(source))),
  ) as unknown;
  const app = launch(Counter, { url: URL_ });
  try {
    expect(JSON.parse(String(await evaluate(program(source))))).toEqual(
      expected,
    );
  } finally {
    await app.destroy();
  }
}

describe.for(WAYS)("%s", ([, way]) => {
  it.for(Object.entries(REFUSED))(
    "refuses %s as Chromium does",
    async ([, node]) => {
      await compare(way(node));
    },
  );
});

describe.for(MOVES)("%s of a focused element", ([, move]) => {
  it.for(Object.entries(HANDLERS))(
    "ends as in Chromium when its blur handler %s",
    async ([, handler]) => {
      await compare(`onBlur(() => { ${handler}; }); ${move};`);
    },
  );
});

const DOCUMENT_HANDLERS = {
  "removes the reference": "mark.remove()",
  "moves the reference to another parent": "other.append(mark)",
  "removes the node": "box.remove()",
  "moves the node elsewhere": "d.append(box)",
  "adds a root": "empty.append(make('u', 'root'))",
  "does nothing": "",
} as const;

const DOCUMENT_MOVES: ReadonlyArray<readonly [string, string]> = [
  ["appendChild", "empty.appendChild(box)"],
  ["insertBefore", "empty.insertBefore(box, mark)"],
  ["replaceChild", "empty.replaceChild(box, mark)"],
  ["append", "empty.append(box)"],
  ["append with another", "empty.append(new Comment('new'), box)"],
  ["prepend", "empty.prepend(box)"],
  ["replaceChildren", "empty.replaceChildren(box)"],
  ["before", "mark.before(box)"],
  ["replaceWith", "mark.replaceWith(box)"],
];

describe.for(DOCUMENT_MOVES)(
  "%s of a focused element into a document",
  ([, move]) => {
    it.for(Object.entries(DOCUMENT_HANDLERS))(
      "ends as in Chromium when its blur handler %s",
      async ([, handler]) => {
        await compare(`
        const empty = document.implementation.createHTMLDocument("");
        const mark = empty.createComment("mark");
        empty.replaceChildren(mark, empty.createComment("last"));
        onBlur(() => { ${handler}; });
        try {
          ${move};
        } finally {
          log.push(new XMLSerializer().serializeToString(empty), box.ownerDocument === empty);
        }
      `);
      },
    );
  },
);

it.for(FRAMES)("moves %s as Chromium does", async ([, move]) => {
  await compare(`
    const frame = make("iframe", "frame");
    other.append(frame);
    await loaded(frame);
    try {
      ${move};
    } finally {
      log.push(frame.isConnected, frame.contentDocument == null, other.isConnected, frame.parentNode?.nodeName ?? null, document.querySelectorAll("iframe").length);
    }
  `);
});

it.for(["box.append", "range.insertNode"])(
  "names the method that a custom element's callback calls during %s, as Chromium does",
  async (method) => {
    await compare(`
      if (customElements.get("x-callback") == null)
        customElements.define("x-callback", class extends HTMLElement {
          connectedCallback() {
            try {
              this.insertBefore(this, null);
            } catch (error) {
              this.title = error.message;
            }
          }
        });
      ${method}(document.createElement("x-callback"));
    `);
  },
);

it("doesn't run a script that comes from a document that can't run scripts, as in Chromium", async () => {
  await compare(`
    globalThis.heard = log;
    const inert = document.implementation.createHTMLDocument("");
    const script = document.createElement("script");
    script.textContent = "heard.push('made')";
    inert.body.append(script);
    log.push("inert");
    other.append(script);
    log.push("moved");
    other.append(new DOMParser().parseFromString("<script>heard.push('parsed')</scr" + "ipt>", "text/html").querySelector("script"));
  `);
});
