import { afterEach, beforeEach, expect, it } from "vitest";
import type { FieldText } from "#renderer";
import { installWindow } from "#dom/window";
import { nodeIdOf } from "#headless-internals";
import {
  elementById,
  hostEdit,
  hostHistory,
  hostSelected,
  shownField,
} from "#renderer";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const apps: Array<ReturnType<typeof launch>> = [];

beforeEach(() => {
  const app = launch(Counter);
  app.profile = "ios";
  apps.push(app);
  installWindow();
});

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

function field(markup = "<input>"): HTMLInputElement {
  const host = document.createElement("form");
  host.innerHTML = markup;
  document.body.append(host);
  const input = host.querySelector<HTMLInputElement>("input, textarea");
  if (input == null) throw new Error("no field");
  input.focus();
  apps[0]?.settle();
  return input;
}

class Keyboard {
  shown: FieldText = { text: "", start: 0, end: 0, marked: null };
  known: FieldText = this.shown;
  sent: Array<() => void> = [];
  readonly id: number;

  constructor(input: HTMLElement) {
    this.id = nodeIdOf(input);
  }

  private edit(next: FieldText): this {
    const base = this.known;
    this.shown = next;
    this.known = next;
    this.sent.push(() => {
      hostEdit(this.id, base, next, true);
    });
    return this;
  }

  replace(from: number, to: number, text: string): this {
    const { shown } = this;
    const caret = from + text.length;
    return this.edit({
      text: shown.text.slice(0, from) + text + shown.text.slice(to),
      start: caret,
      end: caret,
      marked: null,
    });
  }

  type(text: string): this {
    for (const letter of text) {
      const [from, to] = this.shown.marked ?? [
        this.shown.start,
        this.shown.end,
      ];
      this.replace(from, to, letter);
    }
    return this;
  }

  mark(text: string): this {
    const { shown } = this;
    const [from, to] = shown.marked ?? [shown.start, shown.end];
    const caret = from + text.length;
    return this.edit({
      text: shown.text.slice(0, from) + text + shown.text.slice(to),
      start: caret,
      end: caret,
      marked: [from, caret],
    });
  }

  back(): this {
    return this.replace(this.shown.start - 1, this.shown.start, "");
  }

  undo(text: string): this {
    const base = this.known;
    const next = { text, start: text.length, end: text.length, marked: null };
    this.shown = next;
    this.known = next;
    this.sent.push(() => {
      hostHistory(this.id, "undo", base, next);
    });
    return this;
  }

  caret(start: number, end = start): this {
    this.shown = { ...this.shown, start, end };
    this.known = this.shown;
    const { length } = this.shown.text;
    this.sent.push(() => {
      if (elementById(this.id)?.value.length === length)
        hostSelected(this.id, start, end);
    });
    return this;
  }

  deliver(count = this.sent.length): this {
    for (const send of this.sent.splice(0, count)) {
      send();
      apps[0]?.settle();
    }
    const answer = shownField(this.id);
    if (answer == null || this.sent.length > 0 || this.shown.marked != null)
      return this;
    const [text, start, end] = answer;
    this.shown = { text, start, end, marked: null };
    this.known = this.shown;
    return this;
  }
}

const state = (input: HTMLInputElement): Array<unknown> => [
  input.value,
  input.selectionStart,
  input.selectionEnd,
];

it("applies keys in the order they were typed, each with its own input event", () => {
  const input = field();
  const heard: Array<string> = [];
  input.addEventListener("input", (event) => {
    heard.push(`${event.data} ${input.value}`);
  });
  const keyboard = new Keyboard(input).type("Buz").back().type("y").deliver();
  expect(heard).toEqual(["B B", "u Bu", "z Buz", "null Bu", "y Buy"]);
  expect(state(input)).toEqual(["Buy", 3, 3]);
  expect(keyboard.shown.text).toBe("Buy");
});

it("keeps every letter when script sets the value between two keys", () => {
  const input = field();
  input.addEventListener("input", () => {
    input.value = input.value.toUpperCase();
  });
  const keyboard = new Keyboard(input).type("buy milk").deliver(3);
  expect(input.value).toBe("BUY");
  expect(keyboard.shown.text).toBe("buy milk");
  keyboard.deliver();
  expect(state(input)).toEqual(["BUY MILK", 8, 8]);
  expect(keyboard.shown).toMatchObject({ text: "BUY MILK", start: 8 });
});

it("keeps every digit when a filter or beforeinput drops the letters", () => {
  const filtered = field();
  filtered.addEventListener("input", () => {
    filtered.value = filtered.value.replaceAll(/\D/g, "");
  });
  expect(new Keyboard(filtered).type("1a2b3").deliver().shown.text).toBe("123");
  const canceled = field();
  canceled.addEventListener("beforeinput", (event) => {
    if (/\D/.test(event.data ?? "")) event.preventDefault();
  });
  expect(new Keyboard(canceled).type("1a2b3").deliver().shown).toMatchObject({
    text: "123",
    start: 3,
  });
  expect(state(canceled)).toEqual(["123", 3, 3]);
});

it("puts letters typed before a submit cleared the field into the empty field", () => {
  const input = field();
  const keyboard = new Keyboard(input).type("one").deliver().type("two");
  input.value = "";
  keyboard.deliver();
  expect(state(input)).toEqual(["two", 3, 3]);
  expect(keyboard.shown.text).toBe("two");
});

it("takes the same value back without moving the caret of later keys", () => {
  const input = field();
  input.addEventListener("input", () => {
    const { value } = input;
    input.value = value;
  });
  const keyboard = new Keyboard(input).type("Bmilk").caret(1).type("uy ");
  keyboard.deliver();
  expect(state(input)).toEqual(["Buy milk", 4, 4]);
});

it("types at the caret that script sets while keys are in flight", () => {
  const input = field();
  input.addEventListener("input", () => {
    input.setSelectionRange(0, 0);
  });
  const keyboard = new Keyboard(input).type("abc").deliver();
  expect(state(input)).toEqual(["cba", 0, 0]);
  expect(keyboard.shown).toMatchObject({ text: "cba", start: 0, end: 0 });
});

it("replaces the selection that script makes while a key is in flight", () => {
  const input = field();
  const keyboard = new Keyboard(input).type("abc").deliver().type("d");
  input.setSelectionRange(0, 2);
  keyboard.deliver();
  expect(state(input)).toEqual(["dc", 1, 1]);
});

it("follows a caret that moves without a change of text", () => {
  const input = field();
  const keyboard = new Keyboard(input).type("abc").caret(1).deliver();
  expect(state(input)).toEqual(["abc", 1, 1]);
  keyboard.caret(0, 2).deliver();
  expect(state(input)).toEqual(["abc", 0, 2]);
  keyboard.caret(1);
  input.value = "longer";
  keyboard.deliver();
  expect(state(input)).toEqual(["longer", 6, 6]);
});

it("replaces a selection with the same letter and collapses the caret", () => {
  const input = field();
  const keyboard = new Keyboard(input)
    .type("abc")
    .caret(0, 1)
    .type("a")
    .type("x");
  keyboard.deliver();
  expect(state(input)).toEqual(["axbc", 2, 2]);
});

it("stops at the maximum length that the field reaches in JavaScript", () => {
  const input = field("<input maxlength=3>");
  const keyboard = new Keyboard(input).type("abcde").deliver();
  expect(state(input)).toEqual(["abc", 3, 3]);
  expect(keyboard.shown.text).toBe("abc");
  keyboard.back().type("🙂").deliver();
  expect(input.value).toBe("ab");
  keyboard.type("de");
  input.value = "";
  keyboard.deliver();
  expect(input.value).toBe("de");
});

it("deletes before the caret that JavaScript has", () => {
  const input = field();
  const keyboard = new Keyboard(input).type("abc").deliver().back();
  input.value = "wxyz";
  keyboard.deliver();
  expect(state(input)).toEqual(["wxy", 3, 3]);
  keyboard.back();
  input.value = "";
  keyboard.deliver();
  expect(input.value).toBe("");
});

it("applies a correction to the word it replaces, and drops it when the word is gone", () => {
  const input = field();
  const keyboard = new Keyboard(input).type("a teh").deliver();
  keyboard.replace(3, 5, "he").type(" ");
  input.value = "* a teh";
  keyboard.deliver();
  expect(state(input)).toEqual(["* a the ", 8, 8]);
  input.value = "";
  const gone = new Keyboard(input).type("teh").deliver();
  gone.caret(0).deliver().caret(3).deliver().replace(1, 3, "he").type(" x");
  input.value = "";
  gone.deliver();
  expect(input.value).toBe(" x");
});

it("composes on text that script changed", () => {
  const input = field();
  const heard: Array<string> = [];
  for (const type of [
    "compositionstart",
    "compositionupdate",
    "compositionend",
  ])
    input.addEventListener(type, (event) => {
      heard.push(`${type} ${(event as CompositionEvent).data}`);
    });
  const keyboard = new Keyboard(input).type("a").deliver().mark("n").mark("ni");
  input.value = "ABC";
  keyboard.type("你").type("b").deliver();
  expect(state(input)).toEqual(["ABC你b", 5, 5]);
  expect(keyboard.shown.text).toBe("ABC你b");
  expect(heard).toEqual([
    "compositionstart ",
    "compositionupdate n",
    "compositionupdate ni",
    "compositionend 你",
  ]);
});

it("follows the focus that script moves while keys are in flight", () => {
  const first = field("<input maxlength=1><input maxlength=1><input>");
  const boxes = [
    ...(first.parentElement?.querySelectorAll<HTMLInputElement>("input") ?? []),
  ];
  for (const box of boxes)
    box.addEventListener("input", () => {
      (box.nextElementSibling as HTMLInputElement | null)?.focus();
    });
  const keyboard = new Keyboard(first).type("1234").deliver();
  expect(boxes.map((box) => box.value)).toEqual(["1", "2", "34"]);
  expect(keyboard.shown.text).toBe("1");
});

it("drops keys when script blurs the field, and leaves a read-only field alone", () => {
  const input = field();
  const keyboard = new Keyboard(input).type("ab");
  input.blur();
  expect(keyboard.deliver().shown.text).toBe("");
  const locked = field("<input value=set>");
  const other = new Keyboard(locked);
  other.shown = { text: "set", start: 3, end: 3, marked: null };
  other.known = other.shown;
  other.type("x");
  locked.readOnly = true;
  expect(other.deliver().shown.text).toBe("set");
});

it("drops an undo made on text that script replaced, and applies one on current text", () => {
  const input = field();
  const heard: Array<string> = [];
  input.addEventListener("input", (event) => {
    heard.push(event.inputType);
  });
  const keyboard = new Keyboard(input).type("ab").deliver();
  keyboard.undo("a").deliver();
  expect(input.value).toBe("a");
  keyboard.undo("");
  input.value = "script";
  expect(keyboard.deliver().shown.text).toBe("script");
  keyboard.type("s").deliver();
  expect(input.value).toBe("scripts");
  expect(heard).toEqual([
    "insertText",
    "insertText",
    "historyUndo",
    "insertText",
  ]);
});

it("keeps the value that the input handler set when an undo is queued behind it", () => {
  const input = field();
  const heard: Array<string> = [];
  input.addEventListener("input", (event) => {
    heard.push(event.inputType);
    if (input.value === "abc") input.value = "Z";
  });
  const keyboard = new Keyboard(input).type("abc").undo("").type("d");
  expect(keyboard.deliver().shown).toMatchObject({
    text: "Zd",
    start: 2,
    end: 2,
  });
  expect(heard).toEqual([
    "insertText",
    "insertText",
    "insertText",
    "insertText",
  ]);
});

it("answers for a field that is gone with nothing", () => {
  const input = field();
  const keyboard = new Keyboard(input).type("ab");
  input.remove();
  apps[0]?.settle();
  expect(() => keyboard.deliver()).not.toThrow();
  expect(shownField(0)).toBeNull();
});

it("leaves the caret of an email field to the platform and still keeps its letters", () => {
  const input = field("<input type=email>");
  const keyboard = new Keyboard(input).type("a@b").deliver();
  expect(shownField(keyboard.id)).toEqual(["a@b", -1, -1]);
  keyboard.shown = { text: "a@b", start: 3, end: 3, marked: null };
  keyboard.known = keyboard.shown;
  keyboard.caret(0).type("x").deliver();
  expect(input.value).toBe("xa@b");
});
