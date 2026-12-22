import { describe, expect, it } from "vitest";
import { flush, nativeHost, onFlush, plantOps, rejections } from "#renderer";
import { launch } from "@nativium/core/headless";

const INSERT = 5;
const REMOVE = 6;
const SET_TEXT = 7;
const DESTROY = 13;
const HTML_ID = 0;
const BODY_ID = 1;
const NONE = 0xff_ff_ff_ff;
const ABSENT = 9_999_999;

const ARITY = new Map([
  [1, 2],
  [2, 2],
  [3, 1],
  [4, 1],
  [5, 3],
  [6, 1],
  [7, 2],
  [8, 3],
  [9, 2],
  [10, 2],
  [11, 2],
  [12, 1],
  [13, 1],
  [14, 3],
  [15, 1],
  [16, 1],
  [17, 2],
  [18, 3],
  [19, 2],
  [20, 2],
  [21, 2],
  [22, 2],
  [23, 1],
  [24, 3],
  [25, 4],
  [26, 2],
  [27, 3],
  [28, 2],
]);

const PLANTS: Array<[name: string, words: Array<number>, reason: string]> = [
  [
    "a node that doesn't exist",
    [INSERT, BODY_ID, ABSENT, NONE],
    `insert(${BODY_ID}, ${ABSENT}, ${NONE}) on <body> at word`,
  ],
  ["a node that can't be removed", [REMOVE, ABSENT], `node ${ABSENT} doesn't`],
  ["a missing string", [SET_TEXT, BODY_ID, ABSENT], `string ${ABSENT} isn't`],
  [
    "a node under itself",
    [INSERT, BODY_ID, HTML_ID, NONE],
    "the node can't go there",
  ],
  ["an unknown op", [999, 1, 2], "op 999(1, 2"],
];

const CSS = `
  body { margin: 0; font: 10px/10px Ahem }
  .row { display: flex; gap: 2px; padding: 3px }
  .row.on { padding: 7px }
  #tall { height: 100px; overflow: auto } #tall > div { height: 900px }
  input { width: 90px; height: 12px } input:checked { width: 33px }
  input:focus { width: 77px }
  x-card:state(open) { width: 44px; display: block }
  dialog { width: 120px; border: 0 }
  .fade { transition: opacity 1s linear } .fade.gone { opacity: 0 }
`;

class Card extends HTMLElement {
  readonly internals = this.attachInternals();
}

function* everything(root: ParentNode): Generator<Element> {
  for (const child of root.children) {
    yield child;
    if (child.shadowRoot != null) yield* everything(child.shadowRoot);
    if (child instanceof HTMLIFrameElement && child.contentDocument != null)
      yield* everything(child.contentDocument);
    yield* everything(child);
  }
}

type App = ReturnType<typeof launch>;
type Drawn = { text: string | null; width: number; height: number };
type Tree = { role: string; name?: string; children?: ReadonlyArray<Tree> };

function outline(node: Tree, depth = 0): Array<string> {
  return [
    `${" ".repeat(depth)}${node.role} ${node.name ?? ""}`,
    ...(node.children ?? []).flatMap((child) => outline(child, depth + 1)),
  ];
}

function drawn(app: App): Array<Drawn> {
  const core = Reflect.get(app, "core") as { render: () => Array<Drawn> };
  return core.render();
}

function drawnText(app: App): string {
  return drawn(app)
    .map(({ text }) => text ?? "")
    .join("")
    .replaceAll(/\s/g, "");
}

function screen(app: App): Array<string> {
  const lines = [
    document.title,
    app.text(),
    ...outline(app.a11y()),
    ...drawn(app).map(
      ({ text, width, height }) =>
        `${width.toFixed(2)} ${height.toFixed(2)} ${text ?? ""}`,
    ),
  ];
  for (const element of everything(document.documentElement)) {
    const { x, y, width, height } = app.rect(element);
    const box = [x, y, width, height].map((side) => side.toFixed(2)).join(" ");
    const styles = ["display", "opacity", "color", "padding-top"].map((name) =>
      app.style(element, name),
    );
    lines.push(
      `${element.tagName}#${element.id} ${box} ${styles.join(" ")} ${element.scrollTop}`,
    );
  }
  return lines;
}

const found = new Map<string, HTMLElement>();

function element(id: string): HTMLElement {
  const known = found.get(id) ?? document.querySelector<HTMLElement>(`#${id}`);
  if (known == null) throw new Error(`no #${id}`);
  found.set(id, known);
  return known;
}

function findAll(): void {
  found.clear();
  for (const { id } of document.querySelectorAll("[id]")) element(id);
}

function build(): void {
  document.title = "before";
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.append(style);
  document.body.innerHTML = `
    <div id="list" class="row"><p id="a">one</p><p id="b">two</p><!--c--></div>
    <div id="host"><b id="light">light</b> text</div>
    <div id="tall"><div></div></div>
    <input id="field" value="was"><input id="check" type="checkbox">
    <textarea id="area">typed</textarea>
    <dialog id="dialog">in the top layer</dialog>
    <p id="fade" class="fade">fading</p>
    <svg id="svg" width="20" height="20"><rect width="9" height="9"/></svg>
    <x-card id="card">card</x-card>
    <img id="image" src="tall.png"><input id="date" type="date">
    <template id="template"><p>template</p></template>
    <iframe id="frame" srcdoc="<p id=inner>inner</p>"></iframe>`;
}

function changeFirst(plant: Array<number>): void {
  document.title = "after";
  const base = document.createElement("base");
  base.href = "https://example.com/base/";
  document.head.append(base);
  const shadow = element("host").attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>i { padding: 5px }</style><i>in</i><slot></slot>`;
  element("list").append(element("a"));
  if (plant.length > 0) plantOps(...plant);
  element("list").classList.add("on");
  element("a").firstChild!.nodeValue = "one, changed";
  const added = document.createElement("p");
  added.id = "added";
  found.set("added", added);
  added.append("added", document.createElement("br"), new Comment("!"), "text");
  element("list").prepend(added);
}

function changeSecond(): void {
  (element("field") as HTMLInputElement).value = "typed";
  (element("area") as HTMLTextAreaElement).value = "typed over";
  (element("check") as HTMLInputElement).checked = true;
  element("field").focus();
  (element("dialog") as HTMLDialogElement).showModal();
  (element("card") as Card).internals.states.add("open");
  element("card").setAttribute("style", "color: rgb(1, 2, 3)");
  element("b").remove();
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("#added { color: rgb(9, 8, 7) }");
  document.adoptedStyleSheets = [sheet];
  const frame = element("frame") as HTMLIFrameElement;
  frame.contentDocument?.body.append("more");
  const { internals } = element("card") as Card;
  internals.role = "group";
  internals.ariaLabel = "a card";
  internals.ariaDescribedByElements = [element("a")];
  element("field").ariaLabelledByElements = [element("light")];
  (element("date") as HTMLInputElement).value = "2026-02-03";
  element("image").setAttribute("src", "wide.svg");
  element("svg").append(
    document.createElementNS("http://www.w3.org/2000/svg", "circle"),
  );
}

function changeLater(): void {
  element("added").before(element("light"));
  element("a").firstChild!.nodeValue = "later";
  element("list").classList.remove("on");
  element("card").removeAttribute("style");
  (element("check") as HTMLInputElement).checked = false;
  (element("dialog") as HTMLDialogElement).close();
  element("host").append(element("fade"));
  element("host").shadowRoot?.querySelector("i")?.append("!");
  document.adoptedStyleSheets = [];
  element("list").append(
    (element("template") as HTMLTemplateElement).content.cloneNode(true),
  );
  element("frame").remove();
  element("tall").remove();
}

function opsOf(words: Uint32Array): Array<Array<number>> {
  const ops: Array<Array<number>> = [];
  let at = 0;
  while (at < words.length) {
    const size = 1 + ARITY.get(words[at]!)!;
    ops.push([...words.subarray(at, at + size)]);
    at += size;
  }
  return ops;
}

type Loss = { at: number; kind: "skip" | "rest" | "short" };

function losing({ at, kind }: Loss, sent: Array<number>): void {
  const host = nativeHost()!;
  const { apply } = host;
  host.apply = (words, strings) => {
    const ops = opsOf(words);
    const index = at - sent.length;
    for (const [code] of ops) sent.push(code!);
    if (index >= ops.length) return apply(words, strings);
    host.apply = apply;
    if (kind === "short") ops.at(-1)!.pop();
    else ops[index] = kind === "rest" ? [999] : [REMOVE, ABSENT];
    return apply(Uint32Array.from(ops.flat()), strings);
  };
}

type Run = {
  screens: Array<Array<string>>;
  reports: Array<string>;
  sent: Array<number>;
  wordsAfterPlant: number;
};

function wordsAfter(words: Uint32Array, plant: Array<number>): number {
  const start = words.findIndex((_, at) =>
    plant.every((word, index) => words[at + index] === word),
  );
  return start === -1 ? 0 : words.length - start - plant.length;
}

async function run(
  plant: Array<number> = [],
  loss: Loss | null = null,
): Promise<Run> {
  const app = launch(build, {
    images: (src) =>
      (src.endsWith("wide.svg") ? [30, 10, 60, 20, 3, 6] : [12, 24]) as [
        number,
        number,
      ],
  });
  const reports: Array<string> = [];
  const sent: Array<number> = [];
  rejections.report = (message) => {
    reports.push(message);
  };
  app.settle();
  await new Promise((resolve) => setTimeout(resolve, 0));
  findAll();
  element("tall").scrollTop = 250;
  element("fade").classList.add("gone");
  app.settle();
  app.advance(500);
  const host = nativeHost()!;
  const { apply } = host;
  expect(element("tall").scrollTop).toBe(250);
  expect(app.style(element("fade"), "opacity")).toBe("0.5");
  if (loss != null) losing(loss, sent);
  let wordsAfterPlant = 0;
  const stop = onFlush((_, words) => {
    if (plant.length > 0) wordsAfterPlant += wordsAfter(words, plant);
  });
  changeFirst(plant);
  changeSecond();
  flush();
  app.settle();
  const screens = [screen(app)];
  changeLater();
  app.settle();
  screens.push(screen(app));
  host.apply = apply;
  stop();
  document.head.replaceChildren();
  await app.destroy();
  return { screens, reports, sent, wordsAfterPlant };
}

customElements.define("x-card", Card);

describe("a batch with an op the engine rejects", () => {
  for (const [name, words, reason] of PLANTS)
    it(`shows the document after ${name}`, async () => {
      const expected = await run();
      const actual = await run(words);
      expect(actual.wordsAfterPlant).toBeGreaterThan(20);
      expect(actual.screens).toEqual(expected.screens);
      expect(expected.reports).toEqual([]);
      expect(actual.reports).toHaveLength(1);
      expect(actual.reports[0]).toContain(reason);
      expect(actual.reports[0]).toContain("rebuilt from the document");
    });

  it("shows the document after a batch that ends inside an op", async () => {
    const expected = await run();
    const actual = await run([], { at: 0, kind: "short" });
    expect(actual.screens).toEqual(expected.screens);
    expect(actual.reports[0]).toContain("the batch ends inside it");
  });

  it("restores what every kind of op changed", async () => {
    const expected = await run();
    const { sent } = await run([], { at: Infinity, kind: "skip" });
    const known = new Set(sent);
    expect([...ARITY.keys()].filter((code) => !known.has(code))).toEqual([
      DESTROY,
    ]);
    for (const code of known)
      for (const kind of ["skip", "rest"] as const) {
        const lost = `${kind} op ${code}`;
        const loss = { at: sent.indexOf(code), kind };
        const { screens, reports } = await run([], loss);
        expect({ lost, screens }).toEqual({ lost, screens: expected.screens });
        expect(reports).toHaveLength(1);
      }
  });

  it("keeps nodes the app holds outside the document", async () => {
    const app = launch(() => {});
    const reports: Array<string> = [];
    rejections.report = (message) => {
      reports.push(message);
    };
    const [text, comment] = [new Text("held"), new Comment("held")];
    const [fragment, emptied, filled] = [1, 2, 3].map(() =>
      document.createDocumentFragment(),
    ) as [DocumentFragment, DocumentFragment, DocumentFragment];
    fragment.append("in a fragment, ");
    const taken = new Text("taken out, ");
    emptied.append(taken, "left");
    filled.append("text ");
    app.settle();
    plantOps(REMOVE, ABSENT);
    app.settle();
    const host = nativeHost()!;
    const { apply } = host;
    const outcomes: Array<boolean | void> = [];
    host.apply = (...batch) => {
      const outcome = apply(...batch);
      outcomes.push(outcome);
      return outcome;
    };
    text.data = "held, changed, ";
    taken.remove();
    const bold = document.createElement("b");
    bold.append("and an element");
    filled.append(bold);
    document.body.append(text, comment, fragment, taken, filled);
    app.settle();
    comment.before("before the comment, ");
    app.settle();
    host.apply = apply;
    await Promise.resolve();
    expect(drawnText(app)).toBe(
      "held,changed,beforethecomment,inafragment,takenout,textandanelement",
    );
    expect(outcomes.length).toBeGreaterThan(0);
    expect(outcomes).not.toContain(false);
    expect(reports).toHaveLength(1);
    await app.destroy();
  });

  it("moves a slot into the node it holds", async () => {
    const app = launch(build);
    app.settle();
    findAll();
    const root = element("host").attachShadow({ mode: "open" });
    root.innerHTML = "<slot></slot>";
    app.settle();
    expect(app.rect(element("light")).width).toBe(50);
    element("light").append(root.firstChild!);
    app.settle();
    expect(app.rect(element("light")).width).toBe(0);
    await app.destroy();
  });

  it.each([false, true])(
    "moves a tree that holds a slot into the node the slot shows, with the batch lost: %s",
    async (isLost) => {
      const app = launch(build);
      const reports: Array<string> = [];
      rejections.report = (message) => {
        reports.push(message);
      };
      app.settle();
      findAll();
      const root = element("host").attachShadow({ mode: "open" });
      root.innerHTML = "<div><slot></slot></div>";
      app.settle();
      expect(app.rect(element("light")).width).toBe(50);
      if (isLost) plantOps(999);
      element("light").append(root.firstChild!);
      app.settle();
      expect(app.rect(element("light")).width).toBe(0);
      await Promise.resolve();
      expect(reports).toHaveLength(isLost ? 1 : 0);
      await app.destroy();
    },
  );

  it("changes the document of an iframe that left after a repair", async () => {
    const app = launch(() => {});
    const reports: Array<string> = [];
    rejections.report = (message) => {
      reports.push(message);
    };
    const [gone, kept] = [1, 2].map(() => {
      const frame = document.createElement("iframe");
      document.body.append(frame);
      return frame;
    }) as [HTMLIFrameElement, HTMLIFrameElement];
    app.settle();
    const left = gone.contentDocument!;
    const shown = kept.contentDocument!;
    gone.remove();
    app.settle();
    plantOps(REMOVE, ABSENT);
    app.settle();
    for (const owner of [left, shown]) {
      owner.documentElement.remove();
      const html = owner.createElement("html");
      const body = owner.createElement("body");
      body.append("changed");
      html.append(body);
      owner.append(html);
      app.settle();
    }
    expect(drawnText(app)).toBe("changed");
    await Promise.resolve();
    expect(reports).toHaveLength(1);
    await app.destroy();
  });

  it("keeps the page when the rebuild never reaches the engine", async () => {
    const app = launch(build);
    const reports: Array<string> = [];
    rejections.report = (message) => {
      reports.push(message);
    };
    app.settle();
    const before = screen(app);
    const host = nativeHost()!;
    const { apply } = host;
    let calls = 0;
    host.apply = (...batch) => {
      calls += 1;
      if (calls === 2) throw new Error("out of memory");
      return apply(...batch);
    };
    plantOps(REMOVE, ABSENT);
    flush();
    host.apply = apply;
    app.settle();
    expect(calls).toBe(3);
    expect(screen(app)).toEqual(before);
    await Promise.resolve();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain("out of memory");
    await app.destroy();
  });

  it("does not loop when the rebuild is rejected", async () => {
    const app = launch(build);
    const reports: Array<string> = [];
    rejections.report = (message) => {
      reports.push(message);
    };
    app.settle();
    findAll();
    const host = nativeHost()!;
    const { apply } = host;
    let calls = 0;
    host.apply = (...batch) => {
      calls += 1;
      apply(...batch);
      return calls > 2;
    };
    element("a").append("!");
    flush();
    await Promise.resolve();
    host.apply = apply;
    expect(calls).toBe(3);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain("rebuilding it failed");
    await app.destroy();
  });
});
