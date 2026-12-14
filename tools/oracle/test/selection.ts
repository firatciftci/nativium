import { nativeHost } from "@nativium/core/internal/renderer";
import { installWindow, render } from "@nativium/svelte/headless";
import { afterAll, expect } from "vitest";
import { platformProbes } from "#platform-probes";
import {
  isolatedFixture,
  sharded,
  startOracle,
  withClipboard,
} from "./harness.ts";

installWindow();

const FIXTURE = "Selection";

const oracle = await startOracle();
const { fails, group, test } = sharded();
const { page } = oracle;
await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

afterAll(async () => {
  await oracle.close();
});

type Tools = {
  pick: (id: string) => HTMLElement;
  measure: (range: Range) => unknown;
  text: (node: Node | null) => Text;
  name: (node: Node | null | undefined) => string;
  walk: (
    node: Node | null,
    offset: number,
    step: string,
    count: number,
  ) => Array<unknown>;
};

type Case = (document: Document, tools: Tools) => unknown;

function tools(document: Document): Tools {
  const found: Tools = {
    pick: (id) => {
      const found = document.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (found == null) throw new Error(`no ${id}`);
      return found as HTMLElement;
    },
    measure: (range) => {
      const boxes = [
        range.getBoundingClientRect(),
        ...range.getClientRects(),
      ].map((rect) => [rect.x, rect.y, rect.width, rect.height]);
      return { rects: boxes.slice(1), bounds: boxes[0] };
    },
    text: (node) => {
      if (node?.nodeType !== 3) throw new Error("not a text node");
      return node as Text;
    },
    name: (node) => {
      if (node == null) return "null";
      if (node.nodeType === 3)
        return `#text:${(node.textContent ?? "").slice(0, 6)}`;
      return (node as Element).localName;
    },
    walk: (node, offset, step, count) => {
      const selection = document.getSelection();
      if (selection == null) return [];
      if (node != null) selection.collapse(node, offset);
      const [alter, direction, granularity] = step.split(" ", 3);
      const states: Array<unknown> = [];
      for (let index = 0; index < count; index++) {
        selection.modify(alter, direction, granularity);
        states.push([
          found.name(selection.anchorNode),
          selection.anchorOffset,
          found.name(selection.focusNode),
          selection.focusOffset,
        ]);
      }
      return states;
    },
  };
  return found;
}

const RECTS: Record<string, Case> = {
  "across elements": (document, { pick, measure, text }) => {
    const mixed = pick("mixed");
    const italic = mixed.querySelector("i");
    const range = document.createRange();
    range.setStart(text(mixed.firstChild), 2);
    range.setEnd(text(italic?.firstChild ?? null), 3);
    return measure(range);
  },
  "whole paragraph": (document, { pick, measure }) => {
    const range = document.createRange();
    range.selectNodeContents(pick("mixed"));
    return measure(range);
  },
  "selected node": (document, { pick, measure }) => {
    const range = document.createRange();
    range.selectNode(pick("second"));
    return measure(range);
  },
  "line wraps": (document, { pick, measure, text }) => {
    const node = text(pick("wrap").firstChild);
    const range = document.createRange();
    range.setStart(node, 6);
    range.setEnd(node, 30);
    return measure(range);
  },
  "ends at a wrap": (document, { pick, measure, text }) => {
    const node = text(pick("wrap").firstChild);
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, 11);
    return measure(range);
  },
  "collapsed whitespace": (document, { pick, measure, text }) => {
    const spaces = pick("spaces");
    const first = text(spaces.firstChild);
    const inner = text(spaces.firstElementChild?.firstChild ?? null);
    const range = (start: number, end: number): Range => {
      const created = document.createRange();
      created.setStart(first, start);
      created.setEnd(first, end);
      return created;
    };
    const across = document.createRange();
    across.setStart(first, 7);
    across.setEnd(inner, 3);
    return [
      measure(range(1, 3)),
      measure(range(2, 5)),
      measure(range(0, 7)),
      measure(range(7, 10)),
      measure(across),
    ];
  },
  caret: (document, { pick, measure, text }) => {
    const node = text(pick("second").firstChild);
    const range = document.createRange();
    range.setStart(node, 3);
    return measure(range);
  },
  "right to left": (document, { pick, measure, text }) => {
    const rtl = pick("rtl");
    const node = text(rtl.firstChild);
    const range = document.createRange();
    range.setStart(node, 1);
    range.setEnd(text(rtl.querySelector("b")?.firstChild ?? null), 2);
    const inside = document.createRange();
    inside.setStart(node, 1);
    inside.setEnd(node, 6);
    return [measure(range), measure(inside)];
  },
  bidi: (document, { pick, measure, text }) => {
    const node = text(pick("bidi").firstChild);
    const range = document.createRange();
    range.setStart(node, 2);
    range.setEnd(node, 6);
    return measure(range);
  },
  "across paragraphs and a list": (document, { pick, measure, text }) => {
    const list = pick("list");
    const range = document.createRange();
    range.setStart(text(pick("second").firstChild), 7);
    range.setEnd(text(list.querySelectorAll("li")[1]?.firstChild ?? null), 2);
    return measure(range);
  },
  "preserved and transformed": (document, { pick, measure, text }) => {
    const pre = text(pick("pre").firstChild);
    const upper = text(pick("upper").firstChild);
    const range = (node: Text, start: number, end: number): Range => {
      const created = document.createRange();
      created.setStart(node, start);
      created.setEnd(node, end);
      return created;
    };
    return [
      measure(range(pre, 2, 13)),
      measure(range(upper, 3, 6)),
      measure(range(upper, 5, 8)),
    ];
  },
};

const OTHERS: Record<string, Case> = {
  "caret from point": (document, { name }) => {
    const points: Array<[number, number]> = [
      [13, 5],
      [16, 5],
      [-3, 5],
      [300, 5],
      [26, 25],
      [99, 30],
      [5, 64],
      [200, 52],
      [380, 52],
      [12, 90],
      [5, 180],
      [12, 136],
      [302, 145],
      [376, 145],
      [44, 161],
    ];
    const legacy: {
      caretRangeFromPoint: (x: number, y: number) => Range | null;
    } = document;
    return points.map(([x, y]) => {
      const position = document.caretPositionFromPoint(x, y);
      const range = legacy.caretRangeFromPoint(x, y);
      return [
        name(position?.offsetNode),
        position?.offset,
        name(range?.startContainer),
        range?.startOffset,
        range?.collapsed,
      ];
    });
  },
  "user-select": (document) =>
    [...document.querySelectorAll("[data-id], [data-id] *")].map((element) => {
      const style = getComputedStyle(element);
      return [
        element.localName,
        style.getPropertyValue("user-select"),
        style.getPropertyValue("-webkit-user-select"),
      ];
    }),
  "user-select support": () =>
    ["auto", "none", "text", "all", "contain", "element"].map((value) => [
      CSS.supports("user-select", value),
      CSS.supports("-webkit-user-select", value),
    ]),
  "selection text keeps a rendered trailing space": (document) => {
    const box = document.createElement("div");
    document.body.append(box);
    const results = [
      "<p>alpha beta gamma</p>",
      "<p>alpha <b>beta</b> gamma</p>",
      "<p>alpha beta</p><p>gamma</p>",
      '<p style="width: 60px">alpha beta gamma</p>',
      "<p>alpha beta   gamma</p>",
      "<p>alpha beta\n  gamma</p>",
      "<p>beta </p>",
      "<p>beta <br>gamma</p>",
      '<p style="white-space: pre">beta   x</p>',
    ].map((html) => {
      box.innerHTML = html;
      const paragraph = box.querySelector("p");
      const first = paragraph?.firstChild;
      const range = document.createRange();
      const bold = paragraph?.querySelector("b")?.firstChild;
      if (bold != null && bold.nextSibling == null) {
        range.setStart(bold, 0);
        range.setEnd(paragraph?.lastChild ?? bold, 1);
      } else if (first != null) {
        const at = (first.textContent ?? "").indexOf("beta");
        range.setStart(first, at);
        range.setEnd(first, Math.min(at + 5, first.textContent?.length ?? 0));
      }
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(range);
      return [range.toString(), document.getSelection()?.toString()];
    });
    document.getSelection()?.removeAllRanges();
    box.remove();
    return results;
  },
  "::selection colors": (document) =>
    [
      ...document.querySelectorAll(
        "[data-id='painted'], [data-id='painted'] *, [data-id='second']",
      ),
    ].map((element) => {
      const style = getComputedStyle(element, "::selection");
      return [style.color, style.backgroundColor];
    }),
};

async function chromium(probe: Case): Promise<unknown> {
  await oracle.open(FIXTURE);
  return page.evaluate(
    `(${probe.toString()})(document, (${tools.toString()})(document))`,
  );
}

async function headless(probe: Case): Promise<unknown> {
  const component = await isolatedFixture(FIXTURE);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  const result = probe(document, tools(document));
  await app.destroy();
  return result;
}

group("range geometry matches Chromium", () => {
  for (const [name, probe] of Object.entries(RECTS))
    test(name, async () => {
      const ours = await headless(probe);
      const theirs = await chromium(probe);
      expect(ours).toEqual(theirs);
    });
});

group("selection styles and hit testing match Chromium", () => {
  for (const [name, probe] of Object.entries(OTHERS))
    test(name, async () => {
      const ours = await headless(probe);
      const theirs = await chromium(probe);
      expect(ours).toEqual(theirs);
    });
});

const MODIFY: Record<string, Case> = {
  "characters across elements and collapsed spaces": (_, { pick, walk }) => [
    ...walk(pick("mixed").firstChild, 0, "move forward character", 14),
    ...walk(pick("spaces").firstChild, 0, "move forward character", 8),
    ...walk(pick("spaces").firstChild, 3, "move backward character", 3),
  ],
  "words forward and backward": (_, { pick, walk }) => [
    ...walk(pick("mixed").firstChild, 0, "move forward word", 8),
    ...walk(pick("mixed").lastChild, 3, "move backward word", 8),
  ],
  "extending and moving a range": (document, { pick, walk }) => [
    ...walk(pick("mixed").firstChild, 3, "extend forward word", 3),
    ...walk(null, 0, "extend backward character", 2),
    ...walk(null, 0, "move forward character", 1),
    ...walk(pick("mixed").firstChild, 3, "extend backward word", 1),
    ...walk(null, 0, "move backward word", 1),
    document.getSelection()?.direction,
  ],
  "lines keep their x": (_, { pick, walk }) => [
    ...walk(pick("wrap").firstChild, 8, "move forward line", 6),
    ...walk(null, 0, "move backward line", 7),
  ],
  "line boundaries": (_, { pick, walk }) => [
    ...walk(pick("wrap").firstChild, 8, "move forward lineboundary", 2),
    ...walk(null, 0, "move backward lineboundary", 1),
    ...walk(pick("wrap").firstChild, 20, "extend forward lineboundary", 1),
    ...walk(pick("pre").firstChild, 2, "move forward lineboundary", 1),
    ...walk(pick("pre").firstChild, 2, "move forward line", 2),
  ],
  "paragraphs and paragraph boundaries": (_, { pick, walk }) => [
    ...walk(pick("mixed").firstChild, 4, "move forward paragraph", 4),
    ...walk(null, 0, "move backward paragraph", 2),
    ...walk(pick("second").firstChild, 3, "move forward paragraphboundary", 1),
    ...walk(null, 0, "move backward paragraphboundary", 1),
  ],
  "sentences and document boundaries": (_, { pick, walk }) => [
    ...walk(pick("mixed").firstChild, 4, "move forward sentenceboundary", 2),
    ...walk(null, 0, "move backward sentence", 2),
    ...walk(pick("second").firstChild, 3, "move backward documentboundary", 1),
    ...walk(null, 0, "move forward documentboundary", 1),
  ],
  "left and right follow the paragraph direction": (_, { pick, walk }) => [
    ...walk(pick("rtl").firstChild, 1, "move left character", 3),
    ...walk(pick("rtl").firstChild, 1, "move right word", 2),
    ...walk(pick("second").firstChild, 1, "move right character", 2),
  ],
  "a text field": (document, { pick }) => {
    const field = pick("field") as HTMLInputElement;
    field.focus();
    field.setSelectionRange(2, 2);
    const selection = document.getSelection();
    const states: Array<unknown> = [];
    for (const step of [
      "move forward word",
      "extend backward character",
      "move backward word",
      "extend forward lineboundary",
      "move forward line",
    ]) {
      const [alter, direction, granularity] = step.split(" ", 3);
      selection?.modify(alter, direction, granularity);
      states.push([
        field.selectionStart,
        field.selectionEnd,
        field.selectionDirection,
      ]);
    }
    field.blur();
    return states;
  },
  "arguments it ignores": (document, { pick, walk }) => {
    walk(pick("second").firstChild, 2, "move forward character", 0);
    const selection = document.getSelection();
    selection?.modify();
    selection?.modify("move", "forward");
    selection?.modify("jump", "forward", "word");
    selection?.modify("move", "up", "word");
    selection?.modify("move", "forward", "letter");
    const before = [selection?.focusOffset];
    selection?.modify("EXTEND", "Forward", "Word");
    selection?.removeAllRanges();
    selection?.modify("move", "forward", "word");
    return [...before, selection?.rangeCount];
  },
};

group("Selection.modify matches Chromium", () => {
  for (const [name, probe] of Object.entries(MODIFY))
    test(name, async () => {
      const ours = await headless(probe);
      const theirs = await chromium(probe);
      expect(ours).toEqual(theirs);
    });
});

group(
  "Selection.modify across paragraphs and soft wraps matches Chromium",
  () => {
    test("words, sentences, wraps, and a text field", async () => {
      const source = platformProbes.selectionModify?.toString() ?? "";
      await oracle.open(FIXTURE);
      const theirs = await page.evaluate(`({ ${source} }).selectionModify({})`);
      const component = await isolatedFixture(FIXTURE);
      const app = render(component, { viewport: oracle.viewport });
      app.settle();
      const ours = await platformProbes.selectionModify?.({ edit: () => {} });
      await app.destroy();
      expect(ours).toEqual(theirs);
    });
  },
);

const DIFFERENT: Record<string, Case> = {
  "caret from point on a submit input": (document, { name }) => {
    const position = document.caretPositionFromPoint(12, 400);
    return [name(position?.offsetNode), position?.offset];
  },
};

group("known differences from Chromium", () => {
  for (const [name, probe] of Object.entries(DIFFERENT))
    fails(name, async () => {
      const ours = await headless(probe);
      const theirs = await chromium(probe);
      expect(ours).toEqual(theirs);
    });
});

type Step = ["long" | "tap", string, number, number];

const GESTURES: Record<string, Array<Step>> = {
  "long press selects a word": [["long", "mixed", 22, 7]],
  "long press inside nested inline elements": [["long", "mixed", 133, 7]],
  "long press on a space places a caret": [["long", "mixed", 47, 7]],
  "long press on a wrapped line": [["long", "wrap", 25, 21]],
  "long press after a line ends": [["long", "second", 300, 7]],
  "long press on user-select none": [
    ["tap", "second", 22, 7],
    ["long", "none", 22, 7],
  ],
  "long press on user-select all": [["long", "all", 5, 7]],
  "long press on user-select text inside none": [["long", "text", 75, 7]],
  "long press on transformed text": [["long", "upper", 25, 7]],
  "tap places a caret": [
    ["long", "second", 22, 7],
    ["tap", "wrap", 32, 7],
  ],
  "tap on user-select all": [["tap", "all", 5, 7]],
};

function selectionState(document: Document): unknown {
  const selection = document.getSelection();
  const [anchor, focus] = [selection?.anchorNode, selection?.focusNode].map(
    (node) =>
      node == null
        ? "null"
        : `${node.nodeName}:${(node.textContent ?? "").trim().slice(0, 8)}`,
  );
  return [
    selection?.type,
    anchor,
    selection?.anchorOffset,
    focus,
    selection?.focusOffset,
    selection?.toString(),
  ];
}

function pointOf(
  document: Document,
  [, id, dx, dy]: Step,
): { x: number; y: number } {
  const box = document
    .querySelector(`[data-id="${CSS.escape(id)}"]`)
    ?.getBoundingClientRect();
  return { x: (box?.x ?? 0) + dx, y: (box?.y ?? 0) + dy };
}

async function rendered(): Promise<void> {
  await page.evaluate(
    async () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
}

async function chromiumGestures(steps: Array<Step>): Promise<unknown> {
  await oracle.open(FIXTURE);
  const session = await page.context().newCDPSession(page);
  for (const [index, step] of steps.entries()) {
    const { x, y } = await page.evaluate<{ x: number; y: number }>(
      `(${pointOf.toString()})(document, ${JSON.stringify(step)})`,
    );
    await session.send("Input.synthesizeTapGesture", {
      x,
      y,
      duration: step[0] === "long" ? 1200 : 50,
      tapCount: 1,
      gestureSourceType: "touch",
    });
    if (index < steps.length - 1) await page.waitForTimeout(400);
  }
  await rendered();
  await session.detach();
  return page.evaluate(`(${selectionState.toString()})(document)`);
}

async function headlessGestures(steps: Array<Step>): Promise<unknown> {
  const component = await isolatedFixture(FIXTURE);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  for (const step of steps) {
    const { x, y } = pointOf(document, step);
    if (step[0] === "long") app.longPressAt(x, y);
    else app.tapAt(x, y);
  }
  const result = selectionState(document);
  await app.destroy();
  return result;
}

group("touch selection matches Chromium", () => {
  for (const [name, steps] of Object.entries(GESTURES))
    test(name, async () => {
      const ours = await headlessGestures(steps);
      const theirs = await chromiumGestures(steps);
      expect(ours).toEqual(theirs);
    });
});

const WORDS: Array<[id: string, index: number, word: string]> = [
  ["zh", 1, "中华"],
  ["zh", 3, "人民"],
  ["zh", 5, "共和国"],
  ["zh", 8, "成立"],
  ["zh", 9, "了"],
  ["zh-food", 2, "喜欢"],
  ["zh-food", 3, "吃"],
  ["zh-food", 5, "苹果"],
  ["ja", 1, "吾輩"],
  ["ja", 3, "猫"],
  ["ja", 6, "ある"],
  ["ja-cat", 1, "が"],
  ["ja-cat", 3, "好き"],
  ["ja-cat", 4, "です"],
  ["mixed", 2, "hello"],
  ["mixed", 6, "世界"],
  ["tr", 2, "İstanbul'da"],
  ["tr", 13, "güzel"],
  ["tr", 20, "çiçekler"],
  ["latin", 1, "naïve"],
  ["latin", 15, "lait"],
  ["latin", 21, "don't"],
  ["canceled", 11, "menu"],
  ["link", 6, ""],
];

const DICTIONARY = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function letterPoint(
  document: Document,
  [id, index]: [string, number],
): { x: number; y: number } {
  const element = document.querySelector(`[data-id="${CSS.escape(id)}"]`);
  const walker = document.createTreeWalker(
    element ?? document.body,
    NodeFilter.SHOW_TEXT,
  );
  let node = walker.nextNode();
  while (node != null && (node.textContent ?? "").trim() === "")
    node = walker.nextNode();
  const text = node?.textContent ?? "";
  const at = text.length - text.trimStart().length + index;
  const range = document.createRange();
  if (node != null) {
    range.setStart(node, at);
    range.setEnd(node, at + 1);
  }
  const box = range.getBoundingClientRect();
  return { x: box.x + box.width * 0.3, y: box.y + box.height / 2 };
}

function icuBreaks(text: string): Array<number> {
  const breaks = [0];
  const segments = new Intl.Segmenter("und", { granularity: "word" }).segment(
    text,
  );
  for (const { index, segment } of segments)
    breaks.push(index + segment.length);
  return text === "" ? [] : breaks;
}

async function chromiumWord(id: string, index: number): Promise<string> {
  await oracle.open("SelectionWords");
  const { x, y } = await page.evaluate<{ x: number; y: number }>(
    `(${letterPoint.toString()})(document, ${JSON.stringify([id, index])})`,
  );
  const session = await page.context().newCDPSession(page);
  await session.send("Input.synthesizeTapGesture", {
    x,
    y,
    duration: 1200,
    tapCount: 1,
    gestureSourceType: "touch",
  });
  await rendered();
  await session.detach();
  return page.evaluate(() => document.getSelection()?.toString() ?? "");
}

async function headlessWord(
  id: string,
  index: number,
  breaks?: (text: string) => Array<number>,
): Promise<string> {
  const component = await isolatedFixture("SelectionWords");
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  const host = nativeHost();
  if (host == null) throw new Error("no host");
  expect(host.wordBreaks).toBeUndefined();
  if (breaks != null) host.wordBreaks = breaks;
  document.getSelection()?.removeAllRanges();
  const { x, y } = letterPoint(document, [id, index]);
  app.longPressAt(x, y);
  const result = document.getSelection()?.toString() ?? "";
  await app.destroy();
  return result;
}

group("long press finds the words that Chromium finds", () => {
  for (const [id, index, word] of WORDS)
    test(`${id} at ${index}`, async () => {
      expect(await chromiumWord(id, index)).toBe(word);
      expect(await headlessWord(id, index, icuBreaks)).toBe(word);
      if (!DICTIONARY.test(word))
        expect(await headlessWord(id, index)).toBe(word);
    });
});

type Pick = (id: string, selector?: string, index?: number) => Node;

type Copy = {
  fixture: string;
  setup?: (document: Document, pick: Pick) => void;
  press?: [string, number, number];
  isMenu?: boolean;
};

function picker(document: Document): Pick {
  return (id, selector = "", index = 0) => {
    const root = document.querySelector(
      `[data-id="${CSS.escape(id)}"] ${selector}`.trim(),
    );
    if (root == null) throw new Error(`no ${id} ${selector}`);
    const walker = document.createTreeWalker(root, 4);
    const texts: Array<Node> = [];
    while (walker.nextNode() != null)
      if ((walker.currentNode.textContent ?? "").trim() !== "")
        texts.push(walker.currentNode);
    const found = texts[index];
    if (found == null) throw new Error(`no text ${index} in ${id}`);
    return found;
  };
}

const COPIES: Record<string, Copy> = {
  "a partial paragraph": {
    fixture: FIXTURE,
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("mixed"), 5, pick("mixed", "i"), 4);
    },
  },
  "across blocks, a list, and unselectable text": {
    fixture: FIXTURE,
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("second"), 3, pick("all", "b"), 2);
    },
  },
  "preserved and transformed text": {
    fixture: FIXTURE,
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("pre"), 0, pick("upper"), 8);
    },
  },
  "a word inside a paragraph": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("plain"), 2, pick("plain"), 7);
    },
  },
  "a word chosen by long press": {
    fixture: "Clipboard",
    press: ["plain", 22, 7],
  },
  "a long-pressed word copied from the menu": {
    fixture: "Clipboard",
    press: ["rich", 70, 7],
    isMenu: true,
  },
  "the rest of a paragraph": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("plain"), 2, pick("plain"), 28);
    },
  },
  "across two paragraphs": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("plain"), 8, pick("rich"), 4);
    },
  },
  "nested inline formatting": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("rich"), 2, pick("rich", "", 6), 3);
    },
  },
  "inside nested inline elements": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("rich", "em"), 1, pick("rich", "em"), 5);
    },
  },
  "a link": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("rich", "a"), 0, pick("rich", "a"), 6);
    },
  },
  "inside an inline-styled span": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("rich", "span"), 1, pick("rich", "span"), 5);
    },
  },
  "across list items": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("list", "li"), 6, pick("list", "", 2), 5);
    },
  },
  "one whole list item": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("list", "", 1), 0, pick("list", "", 1), 11);
    },
  },
  "around user-select none": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("guarded"), 0, pick("guarded", "", 2), 6);
    },
  },
  "transformed text": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("shout"), 0, pick("shout"), 10);
    },
  },
  "class rules": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("classed"), 1, pick("classed", "", 2), 4);
    },
  },
  "inside a class-styled span": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(
          pick("classed", "span"),
          0,
          pick("classed", "span"),
          6,
        );
    },
  },
  "inside a table cell": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("table", "", 1), 0, pick("table", "", 1), 4);
    },
  },
  "across table cells": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("table"), 5, pick("table", "", 3), 4);
    },
  },
  "a heading and a paragraph": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("box", "h2"), 2, pick("box", "u"), 3);
    },
  },
  "inside an underline": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("box", "u"), 1, pick("box", "u"), 4);
    },
  },
  "a whole block": {
    fixture: "Clipboard",
    setup: (document) => {
      const box = document.querySelector("[data-id='box']");
      if (box != null) document.getSelection()?.selectAllChildren(box);
    },
  },
  "from the end of a heading to the next paragraph": {
    fixture: "Clipboard",
    setup: (document, pick) => {
      document
        .getSelection()
        ?.setBaseAndExtent(pick("box", "h2"), 7, pick("box", "p"), 0);
    },
  },
  "the whole document": {
    fixture: "Clipboard",
    setup: (document) => {
      document.getSelection()?.selectAllChildren(document.body);
    },
  },
};

function copy(document: Document): void {
  const legacy: { execCommand: (command: string) => boolean } = document;
  legacy.execCommand("copy");
}

const READ_CLIPBOARD = `(async () => {
  const [item] = await navigator.clipboard.read({ unsanitized: ["text/html"] });
  const read = async (type) =>
    item?.types.includes(type) === true ? (await item.getType(type)).text() : "";
  return { text: await read("text/plain"), html: await read("text/html") };
})()`;

async function chromiumCopy(
  copied: Copy,
): Promise<{ text: string; html: string }> {
  await oracle.open(copied.fixture);
  if (copied.press != null) {
    const [id, dx, dy] = copied.press;
    const { x, y } = await page.evaluate<{ x: number; y: number }>(
      `(${pointOf.toString()})(document, ${JSON.stringify(["long", id, dx, dy])})`,
    );
    const session = await page.context().newCDPSession(page);
    await session.send("Input.synthesizeTapGesture", {
      x,
      y,
      duration: 1200,
      tapCount: 1,
      gestureSourceType: "touch",
    });
    await rendered();
    await session.detach();
  } else if (copied.setup != null)
    await page.evaluate(
      `(${copied.setup.toString()})(document, (${picker.toString()})(document))`,
    );
  return withClipboard(async () => {
    let result = { text: "", html: "" };
    for (let attempt = 0; attempt < 3 && result.html === ""; attempt++) {
      await page.evaluate(`(${copy.toString()})(document)`);
      result = await page.evaluate<{ text: string; html: string }>(
        READ_CLIPBOARD,
      );
    }
    return result;
  });
}

const HARNESS_STYLE = "* { font-family: Ahem !important; }";

async function headlessCopy(
  copied: Copy,
): Promise<{ text: string; html: string }> {
  const component = await isolatedFixture(copied.fixture);
  const style = document.createElement("style");
  style.textContent = HARNESS_STYLE;
  document.head.append(style);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  if (copied.press != null) {
    const [id, dx, dy] = copied.press;
    const { x, y } = pointOf(document, ["long", id, dx, dy]);
    app.longPressAt(x, y);
  } else copied.setup?.(document, picker(document));
  if (copied.isMenu === true) app.textMenu("copy");
  else copy(document);
  const result = app.copied() ?? { text: "", html: "" };
  await app.destroy();
  style.remove();
  return result;
}

group("copying a selection matches Chromium", () => {
  for (const [name, copied] of Object.entries(COPIES))
    test(name, async () => {
      const ours = await headlessCopy(copied);
      const theirs = await chromiumCopy(copied);
      expect(ours.html).toBe(theirs.html);
      expect(ours.text).toBe(theirs.text);
    });
});
