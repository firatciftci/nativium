import { chromium } from "playwright-core";
import { afterAll, afterEach, describe, expect, inject, it, vi } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { document as root } from "#renderer";
import Editor from "#web/editor.native";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

type Text = {
  number: number;
  text: string;
  start: number;
  end: number;
  composition: [number, number] | null;
};
type Act =
  | ["type", string]
  | ["compose", string]
  | ["recompose", string]
  | ["replace", string]
  | ["back", number]
  | ["enter"]
  | ["backspace"];
type Sample = {
  name: string;
  markup: string;
  listen?: () => void;
  during?: () => void;
  acts: Array<Act>;
};
type Op = [
  name: string,
  detail: Record<string, unknown>,
  replaced?: [start: number, end: number, size: number],
];

const { context: PHONE, meta: PHONE_META } = inject("phone");
const document = root as object as Document;
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.setContent(
  `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
);
const cdp = await page.context().newCDPSession(page);

const apps: Array<Headless> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  document.getSelection()?.removeAllRanges();
  for (const app of apps.splice(0)) await app.destroy();
});

afterAll(async () => {
  await browser.close();
});

function prepare(markup: string): void {
  const editor = document.createElement("div");
  editor.id = "editor";
  editor.setAttribute("contenteditable", "");
  document.body.replaceChildren(editor);
  editor.innerHTML = markup;
  editor.focus();
  document.getSelection()?.selectAllChildren(editor);
  document.getSelection()?.collapseToEnd();
}

function shown(): Text {
  const editor = document.querySelector("#editor");
  const selection = document.getSelection();
  if (editor == null || selection == null) throw new Error("no editor");
  const { anchorNode, anchorOffset } = selection;
  let text = "";
  let start = 0;
  const visit = (node: Node): void => {
    if (anchorNode === node && node.nodeType === 3)
      start = text.length + anchorOffset;
    if (node.nodeType === 3) text += node.nodeValue ?? "";
    for (const [index, child] of [...node.childNodes].entries()) {
      if (anchorNode === node && anchorOffset === index) start = text.length;
      if (text !== "" && child.nodeName === "DIV") text += "\n";
      visit(child);
    }
    if (anchorNode === node && anchorOffset === node.childNodes.length)
      start = Math.max(start, node.nodeType === 3 ? 0 : text.length);
  };
  visit(editor);
  return { number: 0, text, start, end: start, composition: null };
}

function markupOf(): string | undefined {
  return document.querySelector("#editor")?.getHTML();
}

function wordBefore({ text, end }: Text): number {
  return text.slice(0, end).search(/\S*$/);
}

function replaced(state: Text, from: number, to: number, text: string): Text {
  const caret = from + text.length;
  return {
    ...state,
    text: state.text.slice(0, from) + text + state.text.slice(to),
    start: caret,
    end: caret,
    composition: null,
  };
}

function press(state: Text, act: Act): [Text, Array<Op>] {
  const { start, end } = state;
  const [first, last] = state.composition ?? [start, end];
  switch (act[0]) {
    case "type": {
      return [
        replaced(state, first, last, act[1]),
        [["insert", { text: act[1] }, [first, last, act[1].length]]],
      ];
    }
    case "compose": {
      const size = act[1].length;
      return [
        {
          ...replaced(state, first, last, act[1]),
          composition: [first, first + size],
        },
        [
          [
            "mark",
            { text: act[1], start: size, end: size },
            [first, last, size],
          ],
        ],
      ];
    }
    case "recompose": {
      const from = wordBefore(state);
      const size = act[1].length;
      return [
        {
          ...replaced(state, from, end, act[1]),
          composition: [from, from + size],
        },
        [
          ["region", { start: from, end }],
          ["mark", { text: act[1], start: size, end: size }, [from, end, size]],
        ],
      ];
    }
    case "replace": {
      const from = wordBefore(state);
      return [
        replaced(state, from, end, act[1]),
        [
          [
            "replace",
            { start: from, end, text: act[1] },
            [from, end, act[1].length],
          ],
        ],
      ];
    }
    case "back": {
      const at = Math.max(0, end - act[1]);
      return [
        { ...state, start: at, end: at, composition: null },
        [["select", { start: at, end: at }]],
      ];
    }
    case "enter": {
      return [
        replaced(state, start, end, "\n"),
        [["key", { key: "Enter", shift: false }, [start, end, 1]]],
      ];
    }
    case "backspace": {
      const from = start === end ? Math.max(0, start - 1) : start;
      return [
        replaced(state, from, end, ""),
        [["key", { key: "Backspace", shift: false }, [from, end, 0]]],
      ];
    }
  }
}

async function inChromium(sample: Sample): Promise<string | undefined> {
  await page.evaluate(prepare, sample.markup);
  if (sample.listen != null) await page.evaluate(sample.listen);
  if (sample.during != null) await page.evaluate(sample.during);
  for (const act of sample.acts) {
    const state = await page.evaluate(shown);
    switch (act[0]) {
      case "type": {
        await cdp.send("Input.insertText", { text: act[1] });
        break;
      }
      case "compose": {
        await cdp.send("Input.imeSetComposition", {
          text: act[1],
          selectionStart: act[1].length,
          selectionEnd: act[1].length,
        });
        break;
      }
      case "replace":
      case "recompose": {
        await cdp.send("Input.imeSetComposition", {
          text: act[1],
          selectionStart: act[1].length,
          selectionEnd: act[1].length,
          replacementStart: wordBefore(state),
          replacementEnd: state.end,
        });
        if (act[0] === "replace")
          await cdp.send("Input.insertText", { text: act[1] });
        break;
      }
      case "back": {
        for (let step = 0; step < act[1]; step += 1)
          await page.keyboard.press("ArrowLeft");
        break;
      }
      case "enter": {
        await page.keyboard.press("Enter");
        break;
      }
      case "backspace": {
        await page.keyboard.press("Backspace");
      }
    }
  }
  return page.evaluate(markupOf);
}

function typeAll(
  state: Text,
  acts: Array<Act>,
): { typed: Text; run: (view: Headless) => void } {
  let typed = state;
  const waiting: Array<Op> = [];
  for (const act of acts) {
    const [next, ops] = press(typed, act);
    typed = next;
    waiting.push(...ops);
  }
  return {
    typed,
    run: (view) => {
      for (const [name, detail, change] of waiting)
        view.ime(name, {
          ...detail,
          typed: { state: state.number, replaced: change ?? null },
        });
    },
  };
}

function open(
  markup: string,
  listen?: () => void,
  profile: "android" | "ios" = "android",
): Headless {
  const view = launch(Counter, { profile });
  apps.push(view);
  prepare(markup);
  listen?.();
  view.settle();
  return view;
}

function behindTask(
  sample: Sample,
  profile: "android" | "ios" = "android",
): string | undefined {
  const view = open(sample.markup, sample.listen, profile);
  const { run } = typeAll(view.editor() as Text, sample.acts);
  sample.during?.();
  view.settle();
  run(view);
  return markupOf();
}

function cancelsDigits(): void {
  document
    .querySelector<HTMLElement>("#editor")
    ?.addEventListener("beforeinput", (event) => {
      if (/\d/.test(event.data ?? "")) event.preventDefault();
    });
}

function typesUppercase(): void {
  document
    .querySelector<HTMLElement>("#editor")
    ?.addEventListener("input", (event) => {
      const selection = document.getSelection();
      const node = selection?.anchorNode;
      if (event.isComposing || node?.nodeType !== 3) return;
      const at = selection?.anchorOffset ?? 0;
      node.nodeValue = node.nodeValue?.toUpperCase() ?? "";
      selection?.collapse(node, at);
    });
}

function addsGreeting(): void {
  const node = document.querySelector("#editor")?.firstChild;
  if (node?.nodeType === 3) (node as CharacterData).insertData(0, "Hi, ");
}

function clears(): void {
  document.querySelector("#editor")?.replaceChildren();
}

function sends(): void {
  document
    .querySelector<HTMLElement>("#editor")
    ?.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      document.querySelector("#editor")?.replaceChildren();
    });
}

function insertsItself(): void {
  document
    .querySelector<HTMLElement>("#editor")
    ?.addEventListener("beforeinput", (event) => {
      if (event.inputType !== "insertText") return;
      event.preventDefault();
      const range = document.getSelection()?.getRangeAt(0);
      if (range == null) return;
      range.deleteContents();
      range.insertNode(document.createTextNode(event.data ?? ""));
      document.querySelector("#editor")?.normalize();
      document.getSelection()?.collapseToEnd();
    });
}

function renders(): void {
  const editor = document.querySelector<HTMLElement>("#editor");
  editor?.addEventListener("input", (event) => {
    if (event.isComposing) return;
    const text = editor.textContent;
    const at = document.getSelection()?.anchorOffset ?? 0;
    const node = document.createTextNode(text);
    editor.replaceChildren(node);
    document.getSelection()?.collapse(node, Math.min(at, text.length));
  });
}

const letters = (text: string): Array<Act> =>
  Array.from(text, (letter) => ["type", letter]);

const SAMPLES: Array<Sample> = [
  {
    name: "words, a correction, and a new line",
    markup: "",
    acts: [
      ["compose", "b"],
      ["compose", "bu"],
      ["compose", "buy"],
      ["type", "buy"],
      ["type", " "],
      ["compose", "mil"],
      ["type", "mil"],
      ["recompose", "milk"],
      ["type", "milk"],
      ["enter"],
      ["type", "tea"],
      ["backspace"],
      ["type", "n"],
    ],
  },
  {
    name: "a caret moved back into the text",
    markup: "ab",
    acts: [
      ["type", "d"],
      ["back", 1],
      ["type", "c"],
    ],
  },
  {
    name: "a correction after letters that the page refused",
    markup: "",
    listen: cancelsDigits,
    acts: [
      ["type", "s"],
      ["type", "1"],
      ["type", "e"],
      ["type", "2"],
      ["recompose", "see"],
      ["type", "see"],
      ["type", "!"],
    ],
  },
  {
    name: "a correction in text that the page rewrites",
    markup: "",
    listen: typesUppercase,
    acts: [
      ["type", "t"],
      ["type", "e"],
      ["type", "h"],
      ["recompose", "the"],
      ["type", "the"],
    ],
  },
  {
    name: "a correction after the page put text in front",
    markup: "dear reade",
    during: addsGreeting,
    acts: [
      ["recompose", "reader"],
      ["type", "reader"],
      ["type", "."],
    ],
  },
  {
    name: "a caret moved back after the page put text in front",
    markup: "ac",
    during: addsGreeting,
    acts: [
      ["back", 1],
      ["type", "b"],
    ],
  },
  {
    name: "letters typed behind a page that empties its field",
    markup: "sent",
    during: clears,
    acts: [
      ["type", "n"],
      ["type", "e"],
      ["type", "w"],
    ],
  },
  {
    name: "a correction after a sent message that starts with the same letter",
    markup: "",
    listen: sends,
    acts: [
      ...letters("thanks"),
      ["enter"],
      ...letters("teh"),
      ["recompose", "the"],
      ["type", "the"],
    ],
  },
  {
    name: "a correction after a sent message that starts with another letter",
    markup: "",
    listen: sends,
    acts: [
      ...letters("okay"),
      ["enter"],
      ...letters("teh"),
      ["recompose", "the"],
      ["type", "the"],
    ],
  },
  {
    name: "a caret moved back after a sent message",
    markup: "",
    listen: sends,
    acts: [
      ...letters("thanks"),
      ["enter"],
      ...letters("tes"),
      ["back", 1],
      ["type", "x"],
    ],
  },
  {
    name: "composed words after a sent message",
    markup: "",
    listen: sends,
    acts: [
      ["compose", "hi"],
      ["type", "hi"],
      ["enter"],
      ["compose", "h"],
      ["compose", "he"],
      ["type", "hey"],
      ["type", " "],
    ],
  },
  {
    name: "a correction after two new lines",
    markup: "",
    acts: [
      ...letters("ab"),
      ["enter"],
      ["enter"],
      ...letters("teh"),
      ["recompose", "the"],
      ["type", "the"],
    ],
  },
  {
    name: "a caret moved back after two new lines",
    markup: "",
    acts: [
      ...letters("ab"),
      ["enter"],
      ["enter"],
      ...letters("cd"),
      ["back", 1],
      ["type", "x"],
    ],
  },
  {
    name: "a correction where the page inserts the letters",
    markup: "ab",
    listen: insertsItself,
    acts: [
      ...letters(" teh"),
      ["recompose", "the"],
      ["type", "the"],
      ["type", "x"],
    ],
  },
  {
    name: "a correction and composed text where the page renders each edit",
    markup: "",
    listen: renders,
    acts: [
      ...letters("a teh"),
      ["recompose", "the"],
      ["type", "the"],
      ["type", " "],
      ["compose", "\u{304B}"],
      ["compose", "\u{304B}\u{3093}"],
      ["type", "\u{6F22}"],
    ],
  },
  {
    name: "a caret moved back among the same letters after refused ones",
    markup: "",
    listen: cancelsDigits,
    acts: [...letters("aa1aa"), ["back", 1], ["type", "b"]],
  },
  {
    name: "a letter typed between the same letters, and a correction behind it",
    markup: "",
    acts: [
      ...letters("aa aa"),
      ["back", 3],
      ["type", "a"],
      ["back", 1],
      ["type", "b"],
    ],
  },
  {
    name: "a correction when the page's text in front starts like the text",
    markup: "Hi teh",
    during: addsGreeting,
    acts: [
      ["recompose", "the"],
      ["type", "the"],
    ],
  },
  {
    name: "a letter on the empty line between two new ones",
    markup: "",
    acts: [
      ...letters("ab"),
      ["enter"],
      ["enter"],
      ...letters("cd"),
      ["back", 3],
      ["type", "x"],
    ],
  },
  {
    name: "a letter two empty lines back",
    markup: "",
    acts: [
      ...letters("ab"),
      ["enter"],
      ["enter"],
      ["enter"],
      ["back", 2],
      ["type", "x"],
    ],
  },
  {
    name: "a letter on an empty first line",
    markup: "<div><br></div><div>cd</div>",
    acts: [
      ["back", 3],
      ["type", "x"],
    ],
  },
  {
    name: "a correction after more letters than a list of page changes holds",
    markup: "",
    during: addsGreeting,
    acts: [
      ...letters("the quick brown fox ".repeat(60)),
      ...letters("teh"),
      ["recompose", "the"],
      ["type", "the"],
    ],
  },
];

describe("text typed during a long task ends as in Chromium", () => {
  it.each(SAMPLES)("$name", async (sample) => {
    const expected = await inChromium(sample);
    expect(expected).not.toBe("");
    expect(behindTask(sample)).toBe(expected);
  });
});

describe("a late range", () => {
  it.each([
    ["the same letter", "thanks"],
    ["another letter", "okay"],
  ])(
    "replaces the word it was measured on after a sent message that starts with %s, on iOS",
    async (_name, message) => {
      const sample: Sample = {
        name: "",
        markup: "",
        listen: sends,
        acts: [
          ...letters(message),
          ["enter"],
          ...letters("teh"),
          ["replace", "the"],
          ["type", "!"],
        ],
      };
      expect(behindTask(sample, "ios")).toBe(await inChromium(sample));
    },
  );

  it.each([
    ["composed", "recompose"],
    ["replaced", "replace"],
  ] as const)(
    "leaves the text of an editor that got the focus meanwhile, %s, and types the letters after it",
    (_name, act) => {
      const view = open("");
      const other = document.createElement("div");
      other.setAttribute("contenteditable", "");
      other.textContent = "title here";
      document.body.append(other);
      view.settle();
      const { run } = typeAll(view.editor() as Text, [
        ...letters("teh"),
        [act, "the"],
        ...(act === "recompose" ? [["type", "the"] as Act] : []),
        ["type", "!"],
      ]);
      const [first] = [...document.querySelectorAll("[contenteditable]")];
      first?.addEventListener("input", () => {
        if (first.textContent !== "teh") return;
        other.focus();
      });
      run(view);
      expect([first?.textContent, other.textContent]).toEqual([
        "teh",
        "!title here",
      ]);
    },
  );

  it("follows a page that changed the text many times without a letter", () => {
    const view = open("say teh");
    const { run } = typeAll(view.editor() as Text, [
      ["recompose", "the"],
      ["type", "the"],
    ]);
    for (let turn = 0; turn < 300; turn += 1) {
      const node = document.querySelector("#editor")?.firstChild;
      (node as CharacterData).insertData(0, `${String(turn)} `);
      view.editor();
    }
    run(view);
    expect(document.querySelector("#editor")?.textContent).toMatch(
      /^299 298 .* 1 0 say the$/,
    );
  });

  it.each([
    [
      "adds",
      (node: CharacterData, turn: number): void => {
        node.insertData(0, String(turn % 10));
      },
    ],
    [
      "deletes",
      (node: CharacterData): void => {
        node.deleteData(0, 1);
      },
    ],
  ] as const)(
    "passes one late change after many that the keyboard saw, when the page %s text",
    (_name, change) => {
      const sayings: Array<Array<Act>> = [
        [
          ["recompose", "the"],
          ["type", "the"],
        ],
        [["replace", "the"]],
        [["backspace"], ["type", "x"]],
      ];
      for (const acts of sayings) {
        const view = open(`${"y".repeat(200)} say teh`);
        const node = document.querySelector("#editor")?.firstChild;
        const changes = (count: number): void => {
          for (let turn = 0; turn < count; turn += 1) {
            change(node as CharacterData, turn);
            view.editor();
          }
        };
        changes(150);
        const { run } = typeAll(view.editor() as Text, acts);
        changes(1);
        run(view);
        expect(document.querySelector("#editor")?.textContent).toMatch(
          acts[0]?.[0] === "backspace" ? /y say tex$/ : /y say the$/,
        );
      }
    },
  );

  it("drops a correction that is older than every change it kept", () => {
    const view = open("0 say teh");
    const { run } = typeAll(view.editor() as Text, [
      ["recompose", "the"],
      ["type", "the"],
      ["type", "!"],
    ]);
    const node = document.querySelector("#editor")?.firstChild as CharacterData;
    for (let turn = 1; turn <= 1200; turn += 1) {
      node.replaceData(0, 1, String(turn % 10));
      view.editor();
    }
    run(view);
    expect(node.data).toBe("0 say teh!");
  });

  it.each([1, 2])(
    "deletes %s of the lines that two unanswered Enters made",
    (count) => {
      const [late, once] = [true, false].map((isLate) => {
        const view = open("ab");
        const state = view.editor() as Text;
        const enters: Array<Act> = [["enter"], ["enter"]];
        const { typed, run } = typeAll(state, enters);
        if (isLate) run(view);
        else
          for (const act of enters)
            typeAll(view.editor() as Text, [act]).run(view);
        const range = { start: typed.end - count, end: typed.end };
        view.ime("surrounding", {
          ...range,
          typed: {
            state: isLate ? state.number : (view.editor() as Text).number,
            replaced: [range.start, range.end, 0],
          },
        });
        return [markupOf(), view.editor()?.start];
      });
      expect(late).toEqual(once);
      expect(late).toEqual(
        count === 1 ? ["ab<div><br></div>", 3] : ["ab<br>", 2],
      );
    },
  );

  it("tells the keyboard about a new line in the answer to Enter, not after it", () => {
    const view = open("ab");
    const answer = vi.spyOn(Editor, "answer");
    const update = vi.spyOn(Editor, "update");
    typeAll(view.editor() as Text, [["enter"]]).run(view);
    expect(answer.mock.calls.map(([state]) => state?.text)).toEqual(["ab\n"]);
    expect(update.mock.calls.map(([{ text }]) => text)).not.toContain("ab\n");
  });

  it("matches the page's own text once every letter is answered", () => {
    const view = open("", typesUppercase);
    typeAll(view.editor() as Text, letters("teh")).run(view);
    expect(view.editor()).toMatchObject({ text: "TEH", start: 3 });
    typeAll(view.editor() as Text, [
      ["recompose", "the"],
      ["type", "the"],
    ]).run(view);
    expect(markupOf()).toBe("the");
  });

  it("says where a selection starts and ends when its start was dragged back", () => {
    const view = open("hello world", undefined, "ios");
    const node = document.querySelector("#editor")?.firstChild;
    if (node == null) throw new Error("no text");
    document.getSelection()?.setBaseAndExtent(node, 9, node, 2);
    expect(view.editor()).toMatchObject({ start: 2, end: 9 });
  });
});
