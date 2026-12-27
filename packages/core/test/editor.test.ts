import type { CDPSession } from "playwright-core";
import { chromium } from "playwright-core";
import { afterAll, afterEach, describe, expect, inject, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { document as root } from "#renderer";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

type Step =
  | ["insert", string]
  | ["mark", string, number, number]
  | ["region", number, number, string, number, number]
  | ["key", string]
  | ["exec", string]
  | ["select", number, number]
  | ["script", () => void]
  | ["blur"];
type Case = { name: string; markup: string; steps: Array<Step> };

const { context: PHONE, meta: PHONE_META } = inject("phone");

function asDocument(value: object): Document {
  return value as Document;
}

const document = asDocument(root);
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.setContent(
  `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
);
const cdp: CDPSession = await page.context().newCDPSession(page);

const apps: Array<Headless> = [];
afterEach(async () => {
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
  const visit = (node: Node): void => {
    for (const child of node.childNodes) {
      visit(child);
      const text = child as Text;
      const index = child.nodeType === 3 ? text.data.indexOf("|") : -1;
      if (index === -1) continue;
      text.deleteData(index, 1);
      document.getSelection()?.collapse(text, index);
    }
  };
  const selection = document.getSelection();
  if (selection?.rangeCount === 0) selection.collapse(editor, 0);
  visit(editor);
  const log: Array<unknown> = [];
  Reflect.set(globalThis, "editorLog", log);
  for (const type of [
    "keydown",
    "keypress",
    "keyup",
    "beforeinput",
    "input",
    "compositionstart",
    "compositionupdate",
    "compositionend",
  ])
    editor.addEventListener(type, (event) => {
      const field = (name: string): unknown => Reflect.get(event, name) ?? null;
      log.push([
        event.type,
        field("inputType") ?? field("key"),
        field("data") ?? field("keyCode"),
        event.cancelable,
        field("isComposing"),
      ]);
    });
}

function exec(command: string): void {
  const editable = document as { execCommand: (name: string) => boolean };
  const isDone = editable.execCommand(command);
  (Reflect.get(globalThis, "editorLog") as Array<unknown>).push([
    "exec",
    command,
    isDone,
  ]);
}

function selectText([start, end]: [number, number]): void {
  const text = document.querySelector("#editor")?.firstChild;
  if (text != null)
    document.getSelection()?.setBaseAndExtent(text, start, text, end);
}

function blur(): void {
  document.querySelector<HTMLElement>("#editor")?.blur();
}

function result(): unknown {
  const editor = document.querySelector("#editor")!;
  const selection = document.getSelection();
  const mark = (node: Node, offset: number, isEnd: boolean): void => {
    if (node.nodeType === 3)
      (node as Text).insertData(offset, isEnd ? "]" : "[");
    else
      node.insertBefore(
        document.createTextNode(isEnd ? "}" : "{"),
        node.childNodes[offset] ?? null,
      );
  };
  const range = selection?.rangeCount === 1 ? selection.getRangeAt(0) : null;
  const log = Reflect.get(globalThis, "editorLog") as Array<unknown>;
  if (range != null && editor.contains(range.commonAncestorContainer)) {
    mark(range.endContainer, range.endOffset, true);
    mark(range.startContainer, range.startOffset, false);
  }
  return { html: editor.getHTML(), log };
}

async function chromiumRun({ markup, steps }: Case): Promise<unknown> {
  await page.evaluate(prepare, markup);
  for (const step of steps)
    switch (step[0]) {
      case "insert": {
        await cdp.send("Input.insertText", { text: step[1] });
        break;
      }
      case "mark": {
        await cdp.send("Input.imeSetComposition", {
          text: step[1],
          selectionStart: step[2],
          selectionEnd: step[3],
        });
        break;
      }
      case "region": {
        await cdp.send("Input.imeSetComposition", {
          text: step[3],
          selectionStart: step[4],
          selectionEnd: step[5],
          replacementStart: step[1],
          replacementEnd: step[2],
        });
        break;
      }
      case "key": {
        await page.keyboard.press(step[1]);
        break;
      }
      case "exec": {
        await page.evaluate(exec, step[1]);
        break;
      }
      case "select": {
        await page.evaluate(selectText, [step[1], step[2]] as [number, number]);
        break;
      }
      case "script": {
        await page.evaluate(step[1]);
        break;
      }
      case "blur": {
        await page.evaluate(blur);
      }
    }
  return page.evaluate(result);
}

function nativeRun(view: Headless, { markup, steps }: Case): unknown {
  prepare(markup);
  view.settle();
  for (const step of steps)
    switch (step[0]) {
      case "insert": {
        view.ime("insert", { text: step[1] });
        break;
      }
      case "mark": {
        view.ime("mark", { text: step[1], start: step[2], end: step[3] });
        break;
      }
      case "region": {
        view.ime("region", { start: step[1], end: step[2] });
        view.ime("mark", { text: step[3], start: step[4], end: step[5] });
        break;
      }
      case "key": {
        view.ime("key", {
          key: step[1].replace("Shift+", ""),
          shift: step[1].startsWith("Shift+"),
        });
        break;
      }
      case "exec": {
        exec(step[1]);
        view.settle();
        break;
      }
      case "select": {
        selectText([step[1], step[2]]);
        view.settle();
        break;
      }
      case "script": {
        step[1]();
        view.settle();
        break;
      }
      case "blur": {
        blur();
        view.settle();
      }
    }
  return result();
}

function withoutImeKeys(found: unknown): unknown {
  const { html, log } = found as { html: string; log: Array<Array<unknown>> };
  return {
    html,
    log: log.filter(
      (entry) =>
        !(
          String(entry[0]).startsWith("key") &&
          (entry[2] === 229 || entry[1] === "Shift")
        ),
    ),
  };
}

const CASES: Array<Case> = [
  { name: "types a letter", markup: "abc|", steps: [["insert", "x"]] },
  {
    name: "types a space at the end",
    markup: "abc|",
    steps: [["insert", " "]],
  },
  {
    name: "types into the middle",
    markup: "<b>a|bc</b>",
    steps: [["insert", "xy"]],
  },
  {
    name: "composes",
    markup: "abc|",
    steps: [
      ["mark", "に", 1, 1],
      ["mark", "にほ", 2, 2],
    ],
  },
  {
    name: "commits a composition",
    markup: "abc|",
    steps: [
      ["mark", "に", 1, 1],
      ["insert", "日本"],
    ],
  },
  {
    name: "cancels a composition",
    markup: "abc|",
    steps: [
      ["mark", "に", 1, 1],
      ["mark", "", 0, 0],
    ],
  },
  {
    name: "recomposes a word",
    markup: "abc def|",
    steps: [["region", 4, 7, "dog", 3, 3]],
  },
  {
    name: "ends a composition on blur",
    markup: "abc|",
    steps: [["mark", "に", 1, 1], ["blur"]],
  },
  {
    name: "composes Korean syllables",
    markup: "",
    steps: [
      ["mark", "ㅎ", 1, 1],
      ["mark", "하", 1, 1],
      ["mark", "한", 1, 1],
      ["insert", "한"],
      ["mark", "ㄱ", 1, 1],
      ["mark", "그", 1, 1],
      ["mark", "글", 1, 1],
      ["insert", "글"],
    ],
  },
  {
    name: "turns a trailing space back into a plain space",
    markup: "O|",
    steps: [
      ["insert", " "],
      ["insert", "h"],
      ["insert", " "],
      ["insert", " "],
      ["insert", "i"],
    ],
  },
  { name: "presses Enter", markup: "abc|", steps: [["key", "Enter"]] },
  {
    name: "presses Enter mid-word",
    markup: "<p>a|bc</p>",
    steps: [["key", "Enter"]],
  },
  {
    name: "presses Shift+Enter",
    markup: "abc|",
    steps: [["key", "Shift+Enter"]],
  },
  { name: "presses Backspace", markup: "abc|", steps: [["key", "Backspace"]] },
  {
    name: "presses Backspace across blocks",
    markup: "<div>ab</div><div>|cd</div>",
    steps: [["key", "Backspace"]],
  },
  {
    name: "types a line with Enter",
    markup: "",
    steps: [
      ["insert", "hi"],
      ["key", "Enter"],
      ["insert", "yo"],
    ],
  },
];

const HISTORY: Array<Case> = [
  {
    name: "undoes and redoes each IME commit",
    markup: "x|",
    steps: [
      ["insert", "a"],
      ["insert", "b"],
      ["insert", "c"],
      ["exec", "undo"],
      ["exec", "redo"],
    ],
  },
  {
    name: "joins an IME commit to an open paragraph step",
    markup: "x|",
    steps: [
      ["insert", "a"],
      ["insert", "b"],
      ["key", "Enter"],
      ["insert", "c"],
      ["insert", "d"],
      ["exec", "undo"],
      ["exec", "undo"],
      ["exec", "undo"],
    ],
  },
  {
    name: "selects the text an undone Backspace restores",
    markup: "x|",
    steps: [
      ["insert", "a"],
      ["insert", "b"],
      ["key", "Backspace"],
      ["exec", "undo"],
      ["exec", "undo"],
    ],
  },
  {
    name: "coalesces Backspace presses",
    markup: "xabc|",
    steps: [
      ["key", "Backspace"],
      ["key", "Backspace"],
      ["exec", "undo"],
      ["exec", "undo"],
    ],
  },
  {
    name: "undoes a format command and keeps the selection",
    markup: "x|yz",
    steps: [
      ["select", 0, 2],
      ["exec", "bold"],
      ["exec", "undo"],
      ["exec", "redo"],
    ],
  },
  {
    name: "drops the redo steps on a new edit",
    markup: "x|",
    steps: [
      ["insert", "a"],
      ["insert", "b"],
      ["exec", "undo"],
      ["insert", "c"],
      ["exec", "redo"],
    ],
  },
  {
    name: "undoes a committed composition",
    markup: "x|",
    steps: [
      ["mark", "に", 1, 1],
      ["mark", "にほ", 2, 2],
      ["insert", "日本"],
      ["exec", "undo"],
      ["exec", "redo"],
    ],
  },
  {
    name: "keeps a node a script adds between edits",
    markup: "x|",
    steps: [
      ["insert", "a"],
      ["insert", "b"],
      [
        "script",
        () =>
          document
            .querySelector("#editor")
            ?.append(document.createElement("hr")),
      ],
      ["exec", "undo"],
      ["exec", "undo"],
      ["exec", "redo"],
    ],
  },
  {
    name: "keeps an attribute a script sets on a formatted node",
    markup: "x|yz",
    steps: [
      ["select", 0, 2],
      ["exec", "bold"],
      [
        "script",
        () => document.querySelector("#editor b")?.setAttribute("title", "t"),
      ],
      ["exec", "undo"],
      ["exec", "redo"],
    ],
  },
  {
    name: "keeps coalescing Backspace across a script change elsewhere",
    markup: "xabc|",
    steps: [
      ["key", "Backspace"],
      ["script", () => document.querySelector("#editor")?.prepend("p")],
      ["key", "Backspace"],
      ["exec", "undo"],
    ],
  },
  {
    name: "undoes by offset after a script edits the same text",
    markup: "x|",
    steps: [
      ["insert", "a"],
      [
        "script",
        () =>
          (
            document.querySelector("#editor")?.firstChild as Text | null
          )?.insertData(0, "q"),
      ],
      ["exec", "undo"],
      ["exec", "redo"],
    ],
  },
  {
    name: "skips an undo step whose text a script removed",
    markup: "x|",
    steps: [
      ["insert", "a"],
      [
        "script",
        () => {
          const editor = document.querySelector("#editor");
          editor?.replaceChildren("new");
          if (editor?.firstChild != null)
            document.getSelection()?.collapse(editor.firstChild, 2);
        },
      ],
      ["exec", "undo"],
      ["exec", "redo"],
    ],
  },
  {
    name: "reports nothing to undo",
    markup: "x|",
    steps: [
      ["exec", "undo"],
      ["exec", "redo"],
    ],
  },
];

describe("undo and redo on Android match Chromium", () => {
  for (const sample of HISTORY)
    it(sample.name, async () => {
      const view = launch(Counter, { profile: "android" });
      apps.push(view);
      const expected = await chromiumRun(sample);
      expect(withoutImeKeys(nativeRun(view, sample))).toEqual(
        withoutImeKeys(expected),
      );
    });
});

describe("keyboard input on Android matches Chromium", () => {
  for (const sample of CASES)
    it(sample.name, async () => {
      const view = launch(Counter, { profile: "android" });
      apps.push(view);
      const expected = await chromiumRun(sample);
      expect(withoutImeKeys(nativeRun(view, sample))).toEqual(
        withoutImeKeys(expected),
      );
    });
});

function focusFromScript(html: string): unknown {
  const editor = document.createElement("div");
  editor.setAttribute("contenteditable", "");
  editor.innerHTML = html;
  document.body.replaceChildren(editor);
  document.getSelection()?.removeAllRanges();
  editor.focus();
  const selection = document.getSelection();
  return [
    selection?.anchorNode?.nodeName,
    selection?.anchorNode?.textContent,
    selection?.anchorOffset,
    selection?.isCollapsed,
  ];
}

function open(profile: "android" | "ios", markup: string): Headless {
  const view = launch(Counter, { profile });
  apps.push(view);
  prepare(markup);
  view.settle();
  return view;
}

function log(): Array<unknown> {
  return Reflect.get(globalThis, "editorLog") as Array<unknown>;
}

describe("the editing bridge", () => {
  it("reports the editing host's text, selection, and keyboard traits", () => {
    const view = open(
      "android",
      "<div>ab</div><div>c<br>d|</div><img src=x>\n  <p>  e  f </p>",
    );
    const editor = document.querySelector<HTMLElement>("#editor");
    editor?.setAttribute("enterkeyhint", "send");
    editor?.setAttribute("autocapitalize", "words");
    editor?.blur();
    editor?.focus();
    expect(view.editor()).toMatchObject({
      text: "ab\nc\nd\n\u{FFFC}\ne f",
      start: 6,
      end: 6,
      composition: null,
      enterkeyhint: "send",
      autocapitalize: "words",
      inputmode: null,
    });
    view.ime("select", { start: 4, end: 6 });
    expect(document.getSelection()?.toString()).toBe("\nd");
    expect(view.editor()).toMatchObject({ start: 4, end: 6 });
  });

  it("places the caret at the start when focus comes from script, as Chromium does", async () => {
    const markup = "<p><b>one</b> two</p>";
    const expected = await page.evaluate(focusFromScript, markup);
    const view = launch(Counter, { profile: "android" });
    apps.push(view);
    expect(focusFromScript(markup)).toEqual(expected);
  });

  it("tells the keyboard what a hardware key typed", () => {
    const view = open("android", "ab|");
    view.hardwareKey("c");
    expect(view.editor()).toMatchObject({ text: "abc", start: 3, end: 3 });
  });

  it("tells the keyboard about every empty line", () => {
    const view = open("android", "ab|");
    view.ime("key", { key: "Enter" });
    expect(view.editor()).toMatchObject({ text: "ab\n", start: 3, end: 3 });
    view.ime("key", { key: "Enter" });
    expect(view.editor()).toMatchObject({ text: "ab\n\n", start: 4, end: 4 });
    view.ime("insert", { text: "c" });
    expect(view.editor()).toMatchObject({ text: "ab\n\nc", start: 5 });
  });

  it("tells the keyboard about an empty first line", () => {
    const view = open("android", "<div><br></div><div>|ab</div>");
    expect(view.editor()).toMatchObject({ text: "\nab", start: 1, end: 1 });
  });

  it("deletes around the caret for deleteSurroundingText", () => {
    const view = open("android", "hello| world");
    view.ime("surrounding", { start: 3, end: 8 });
    expect(view.editor()).toMatchObject({ text: "helrld", start: 3, end: 3 });
    expect(log()).toEqual([
      ["keydown", "Unidentified", 229, true, false],
      ["beforeinput", "deleteContentForward", null, true, false],
      ["input", "deleteContentForward", null, false, false],
      ["beforeinput", "deleteContentBackward", null, true, false],
      ["input", "deleteContentBackward", null, false, false],
      ["keyup", "Unidentified", 229, true, false],
    ]);
  });

  it("wraps IME edits in 229 key events on Android", () => {
    open("android", "ab|").ime("insert", { text: "c" });
    expect(log()).toEqual([
      ["keydown", "Unidentified", 229, true, false],
      ["beforeinput", "insertText", "c", true, false],
      ["input", "insertText", "c", false, false],
      ["keyup", "Unidentified", 229, true, false],
    ]);
  });

  it("fires the key's own events for a typed character on iOS", () => {
    open("ios", "ab|").ime("insert", { text: "c" });
    expect(log()).toEqual([
      ["keydown", "c", 67, true, false],
      ["keypress", "c", 99, true, false],
      ["beforeinput", "insertText", "c", true, false],
      ["input", "insertText", "c", false, false],
      ["keyup", "c", 67, true, false],
    ]);
  });

  it("commits marked text the way WebKit does on iOS", () => {
    const view = open("ios", "ab|");
    view.ime("mark", { text: "に", start: 1, end: 1 });
    view.ime("mark", { text: "にほ", start: 2, end: 2 });
    expect(view.editor()).toMatchObject({ composition: [2, 4] });
    view.ime("insert", { text: "日本" });
    expect(view.editor()).toMatchObject({
      text: "ab日本",
      start: 4,
      composition: null,
    });
    expect(log()).toEqual([
      ["compositionstart", null, "", true, null],
      ["compositionupdate", null, "に", true, null],
      ["beforeinput", "insertCompositionText", "に", false, true],
      ["input", "insertCompositionText", "に", false, true],
      ["compositionupdate", null, "にほ", true, null],
      ["beforeinput", "insertCompositionText", "にほ", false, true],
      ["input", "insertCompositionText", "にほ", false, true],
      ["beforeinput", "deleteCompositionText", null, false, true],
      ["input", "deleteCompositionText", null, false, true],
      ["beforeinput", "insertFromComposition", "日本", true, false],
      ["input", "insertFromComposition", "日本", false, false],
      ["compositionend", null, "日本", true, null],
    ]);
  });

  it("replaces a range for autocorrect with insertReplacementText", () => {
    const view = open("ios", "teh| cat");
    view.ime("replace", { start: 0, end: 3, text: "the" });
    expect(view.editor()).toMatchObject({ text: "the cat", start: 3, end: 3 });
    expect(log()).toEqual([
      ["beforeinput", "insertReplacementText", null, true, false],
      ["input", "insertReplacementText", null, false, false],
    ]);
  });

  it("keeps the DOM when a page cancels beforeinput", () => {
    const view = open("android", "ab|");
    document
      .querySelector("#editor")
      ?.addEventListener("beforeinput", (event) => {
        event.preventDefault();
      });
    view.ime("insert", { text: "c" });
    expect(view.editor()).toMatchObject({ text: "ab", start: 2 });
  });

  it("answers caret and selection geometry and finds the caret under a point", () => {
    const view = open("android", "abc|");
    const caret = view.ime("caret", { offset: 1 }) as Array<number>;
    const rects = view.ime("rects", { start: 0, end: 2 }) as Array<
      Array<number>
    >;
    expect(caret).toHaveLength(4);
    expect(rects).toHaveLength(1);
    const [left = 0, , width = 0] = rects[0] ?? [];
    const [x = 0, y = 0, , height = 0] = caret;
    expect(x).toBe(left + width / 2);
    expect(view.ime("closest", { x: x + 1, y: y + height / 2 })).toBe(1);
    expect(view.textSelection()?.caret?.slice(0, 4)).toEqual(
      view.ime("caret", { offset: 3 }),
    );
  });

  it("runs the platform's undo and redo with a cancelable beforeinput", () => {
    const view = open("android", "ab|");
    view.ime("insert", { text: "c" });
    expect(view.editor()).toMatchObject({ undo: true, redo: false });
    log().length = 0;
    view.ime("undo");
    expect(view.editor()).toMatchObject({ text: "ab", start: 2 });
    expect(view.editor()).toMatchObject({ undo: false, redo: true });
    document
      .querySelector("#editor")
      ?.addEventListener("beforeinput", (event) => {
        event.preventDefault();
      });
    view.ime("redo");
    expect(view.editor()).toMatchObject({ text: "ab" });
    expect(log()).toEqual([
      ["beforeinput", "historyUndo", null, true, false],
      ["input", "historyUndo", null, false, false],
      ["beforeinput", "historyRedo", null, true, false],
    ]);
  });

  it("tells the host when focus leaves the editing host", () => {
    const view = open("android", "ab|");
    expect(view.editor()).not.toBeNull();
    document.querySelector<HTMLElement>("#editor")?.blur();
    expect(view.editor()).toBeNull();
  });
});
