import { render } from "@nativium/svelte/headless";
import { afterEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { nativeHost, document as root, wordBreaks } from "#renderer";
import { nodeIdOf } from "@nativium/core/internal/headless";
import { NativeView } from "@nativium/core/internal/native";
import TextSelection from "./fixtures/TextSelection.svelte";

function asDocument(value: object): Document {
  return value as Document;
}

const document = asDocument(root);
const apps: Array<Headless> = [];
const listeners: Array<[string, (event: Event) => void]> = [];

function listen(type: string, listener: (event: Event) => void): void {
  listeners.push([type, listener]);
  document.addEventListener(type, listener);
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

function open(): Headless {
  const app = render(TextSelection);
  apps.push(app);
  return app;
}

afterEach(async () => {
  for (const [type, listener] of listeners.splice(0))
    document.removeEventListener(type, listener);
  document.getSelection()?.removeAllRanges();
  for (const app of apps.splice(0)) await app.destroy();
});

async function changes(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

it("selects a word on long press and shows highlights, handles, and the menu", async () => {
  const view = open();
  const events: Array<string> = [];
  for (const type of ["selectstart", "contextmenu", "selectionchange", "click"])
    listen(type, () => {
      events.push(type);
    });
  expect(view.longPressAt(70, 13)).toBe(true);
  await changes();
  expect(document.getSelection()?.toString()).toBe("beta");
  expect(events).toEqual(["selectstart", "contextmenu", "selectionchange"]);
  expect(view.textSelection()).toMatchObject({
    pieces: [{ x: 68, y: 8, width: 40, height: 10 }],
    handles: [
      [68, 8, 10],
      [108, 8, 10],
    ],
    menu: ["copy", "share", "selectAll"],
    text: "beta",
  });
});

it("offers the iOS edit menu on iOS", () => {
  const view = open();
  view.profile = "ios";
  view.longPressAt(70, 13);
  expect(view.textSelection()?.menu).toEqual([
    "copy",
    "lookUp",
    "translate",
    "share",
  ]);
});

it("extends the selection by dragging a handle", () => {
  const view = open();
  view.longPressAt(70, 13);
  view.dragHandle("end", [
    { x: 108, y: 30 },
    { x: 140, y: 30 },
    { x: 172, y: 30 },
  ]);
  expect(document.getSelection()?.toString()).toBe("beta gamma");
  expect(view.textSelection()?.menu).not.toBeNull();
  view.dragHandle("start", [
    { x: 68, y: 30 },
    { x: 10, y: 30 },
  ]);
  expect(document.getSelection()?.toString()).toBe("alpha beta gamma");
});

it("extends by word on Android once a handle moves into the next word", () => {
  const view = open();
  view.longPressAt(70, 13);
  view.dragHandle("end", [
    { x: 108, y: 30 },
    { x: 125, y: 30 },
  ]);
  expect(document.getSelection()?.getRangeAt(0).toString()).toBe("beta ");
  view.dragHandle("end", [
    { x: 118, y: 30 },
    { x: 125, y: 30 },
    { x: 150, y: 30 },
  ]);
  expect(document.getSelection()?.toString()).toBe("beta gamma");
});

it("moves by character on Android inside the word and while shrinking", () => {
  const view = open();
  view.longPressAt(70, 13);
  view.dragHandle("end", [
    { x: 108, y: 30 },
    { x: 90, y: 30 },
  ]);
  expect(document.getSelection()?.toString()).toBe("be");
  view.dragHandle("end", [
    { x: 88, y: 30 },
    { x: 80, y: 30 },
    { x: 100, y: 30 },
  ]);
  expect(document.getSelection()?.toString()).toBe("bet");
  view.dragHandle("start", [
    { x: 68, y: 30 },
    { x: 40, y: 30 },
  ]);
  expect(document.getSelection()?.toString()).toBe(" bet");
  view.dragHandle("start", [
    { x: 58, y: 30 },
    { x: 30, y: 30 },
  ]);
  expect(document.getSelection()?.toString()).toBe("alpha bet");
});

it("moves by character on iOS", () => {
  const view = open();
  view.profile = "ios";
  view.longPressAt(70, 13);
  view.dragHandle("end", [
    { x: 108, y: 30 },
    { x: 125, y: 30 },
  ]);
  expect(document.getSelection()?.toString()).toBe("beta g");
  view.dragHandle("start", [
    { x: 68, y: 30 },
    { x: 40, y: 30 },
  ]);
  expect(document.getSelection()?.toString()).toBe("ha beta g");
});

it("keeps touch selections directionless on Android, as Chrome does", () => {
  const view = open();
  const targets: Array<string> = [];
  listen("selectstart", (event) => {
    targets.push((event.target as Node).nodeName);
  });
  view.longPressAt(70, 13);
  expect(targets).toEqual(["#text"]);
  expect(document.getSelection()?.direction).toBe("none");
  view.dragHandle("start", [
    { x: 68, y: 30 },
    { x: 10, y: 30 },
  ]);
  expect(document.getSelection()?.toString()).toBe("alpha beta");
  expect(document.getSelection()?.direction).toBe("none");
});

it("makes touch selections directional on iOS, with the anchor at the handle that stays", () => {
  const view = open();
  view.profile = "ios";
  view.longPressAt(70, 13);
  const selection = document.getSelection();
  expect(selection?.direction).toBe("forward");
  view.dragHandle("start", [
    { x: 68, y: 30 },
    { x: 40, y: 30 },
  ]);
  expect(selection?.direction).toBe("backward");
  expect(selection?.anchorOffset).toBe(10);
  view.dragHandle("end", [
    { x: 108, y: 30 },
    { x: 125, y: 30 },
  ]);
  expect(selection?.direction).toBe("forward");
});

it("highlights the whole line box, as Chromium paints a selection", () => {
  const view = open();
  const line = view.rect(
    view.find((element) => element.classList.contains("tall")),
  );
  view.longPressAt(line.x + 5, line.y + 15);
  expect(document.getSelection()?.toString()).toBe("tall");
  const [piece] = view.textSelection()?.pieces ?? [];
  expect([piece?.y, piece?.height]).toEqual([line.y, 30]);
});

it("hides the menu while a handle moves", () => {
  const view = open();
  view.longPressAt(70, 13);
  view.dragHandle("end", [{ x: 108, y: 30 }]);
  expect(view.textSelection()?.menu).toBeNull();
});

it("copies plain text and HTML and then clears the selection", () => {
  const view = open();
  view.longPressAt(70, 13);
  view.textMenu("copy");
  const copied = view.copied();
  expect(copied?.text).toBe("beta");
  expect(copied?.html).toMatch(/^<span style="[^"]+">beta<\/span>$/);
  expect(view.textSelection()).toBeNull();
});

it("lets a copy listener replace the copied data", () => {
  const view = open();
  listen("copy", (event) => {
    const clipboard = (event as ClipboardEvent).clipboardData;
    clipboard?.setData("text/plain", "custom");
    event.preventDefault();
  });
  view.longPressAt(70, 13);
  view.textMenu("copy");
  expect(view.copied()).toEqual({ text: "custom", html: "" });
});

it("selects everything from the menu", () => {
  const view = open();
  view.longPressAt(70, 13);
  view.textMenu("selectAll");
  expect(document.getSelection()?.toString()).toBe(
    "alpha beta gamma\n\nred text\n\nown menu\n\nhidden words here\n\nclicks 0\n\n中华人民共和国成立了\n\nwhite on blue\n\ntinted\n\na link\n\ntall line",
  );
});

it("clears the handles on a tap and doesn't click after a long press", () => {
  const view = open();
  const counter = view.byText("clicks 0");
  const box = view.rect(counter);
  view.longPressAt(box.x + 2, box.y + 5);
  expect(view.text(counter)).toBe("clicks 0");
  view.tapAt(20, 13);
  expect(view.textSelection()).toBeNull();
  expect(document.getSelection()?.type).toBe("Caret");
});

it("leaves double and triple taps as taps", () => {
  const view = open();
  for (let count = 0; count < 3; count++) view.tapAt(70, 13);
  expect(document.getSelection()?.type).toBe("Caret");
  expect(view.textSelection()).toBeNull();
});

it("doesn't select user-select none text or text controls", () => {
  const view = open();
  expect(view.longPressAt(20, 33)).toBe(false);
  const field = view.byTag("input");
  const box = view.rect(field);
  expect(view.longPressAt(box.x + 5, box.y + 5)).toBe(false);
  expect(view.textSelection()).toBeNull();
});

it("selects without the menu when the page cancels contextmenu", () => {
  const view = open();
  expect(view.longPressAt(30, 43)).toBe(true);
  expect(document.getSelection()?.toString()).toBe("own");
  expect(view.textSelection()?.handles).not.toBeNull();
  expect(view.textSelection()?.menu).toBeNull();
});

it("leaves a press that a native context menu claimed to the menu", () => {
  const view = open();
  const requests: Array<string> = [];
  view.longPressAt(70, 13);
  const events: Array<string> = [];
  for (const type of ["selectstart", "contextmenu"])
    listen(type, () => {
      events.push(type);
    });
  const menu = new NativeView(
    "menu",
    { anchor: nodeIdOf(view.byText("own menu")), mode: "context" },
    (type) => {
      requests.push(type);
      return [];
    },
  );
  expect(view.longPressAt(30, 43)).toBe(false);
  menu.destroy();
  expect(requests).toEqual(["menu-request"]);
  expect(events).toEqual([]);
  expect(document.getSelection()?.toString()).toBe("beta");
  expect(view.textSelection()?.menu).toBeNull();
});

it("doesn't select a link", () => {
  const view = open();
  const events: Array<string> = [];
  for (const type of ["selectstart", "contextmenu"])
    listen(type, () => {
      events.push(type);
    });
  const link = view.byText("a link");
  const box = view.rect(link);
  expect(view.longPressAt(box.x + 3, box.y + 5)).toBe(false);
  expect(events).toEqual(["contextmenu"]);
  expect(document.getSelection()?.rangeCount ?? 0).toBe(0);
});

it("respects a canceled selectstart", () => {
  const view = open();
  listen("selectstart", (event) => {
    event.preventDefault();
  });
  expect(view.longPressAt(70, 13)).toBe(true);
  expect(document.getSelection()?.rangeCount).toBe(0);
});

function selectText(
  view: Headless,
  label: string,
  start: number,
  end: number,
): void {
  const text = view.byText(label).firstChild;
  if (text == null) throw new Error("no text");
  document.getSelection()?.setBaseAndExtent(text, start, text, end);
}

it("draws a script selection without handles and with ::selection colors", () => {
  const view = open();
  selectText(view, "red text", 0, 3);
  expect(view.textSelection()).toMatchObject({
    pieces: [{ x: 8, y: 18, width: 30, height: 10 }],
    handles: null,
    menu: null,
    text: "",
  });
  expect(view.selectionPaint()).toEqual([
    {
      kind: "background",
      x: 8,
      y: 18,
      width: 30,
      height: 10,
      color: "rgb(255, 0, 0)",
    },
  ]);
  document.getSelection()?.removeAllRanges();
  expect(view.textSelection()).toBeNull();
});

it("paints the selected text over its background in the ::selection color", () => {
  const view = open();
  selectText(view, "white on blue", 6, 13);
  const box = view.rect(view.byText("white on blue"));
  const [background, run] = view.selectionPaint();
  expect(background).toEqual({
    kind: "background",
    x: 68,
    y: box.y,
    width: 70,
    height: 10,
    color: "rgb(0, 0, 255)",
  });
  expect(run).toEqual({
    kind: "text",
    x: 68,
    y: box.y,
    width: 70,
    height: 10,
    color: "rgb(255, 255, 255)",
  });
});

it("uses the platform's selection colors by default", () => {
  const view = open();
  selectText(view, "tinted", 0, 4);
  expect(view.selectionPaint().map(({ color }) => color)).toEqual([
    "rgba(51, 181, 229, 0.4)",
    "rgb(0, 0, 0)",
  ]);
  view.prefer({ dark: true });
  selectText(view, "tinted", 1, 4);
  expect(view.selectionPaint().map(({ color }) => color)).toEqual([
    "rgba(85, 163, 255, 0.6)",
    "rgb(59, 59, 59)",
  ]);
  view.profile = "ios";
  view.prefer({ dark: false });
  selectText(view, "tinted", 0, 3);
  expect(view.selectionPaint().map(({ color }) => color)).toEqual([
    "rgba(0, 136, 255, 0.2)",
  ]);
});

it("finds words with the host's word breaker", () => {
  const view = open();
  const host = nativeHost();
  if (host == null) throw new Error("no host");
  host.wordBreaks = icuBreaks;
  const box = view.rect(view.byText("中华人民共和国成立了"));
  view.longPressAt(box.x + 13, box.y + 5);
  expect(document.getSelection()?.toString()).toBe("中华");
  view.longPressAt(box.x + 53, box.y + 5);
  expect(document.getSelection()?.toString()).toBe("共和国");
});

it("falls back to Unicode word boundaries only without a host word breaker", () => {
  const view = open();
  expect(nativeHost()?.wordBreaks).toBeUndefined();
  const box = view.rect(view.byText("中华人民共和国成立了"));
  view.longPressAt(box.x + 13, box.y + 5);
  expect(document.getSelection()?.toString()).toBe("华");
});

it("agrees with ICU on Latin, Turkish, and mixed strings", () => {
  open();
  for (const text of [
    "alpha beta gamma",
    "İstanbul'da güzel çiçekler açtı.",
    "naïve café-au-lait, don't stop: 3.14 x2",
    "e-mail me@example.com (now)",
  ])
    expect(wordBreaks(text)).toEqual(icuBreaks(text));
});

it("clips highlights to scroll containers", () => {
  const view = open();
  const hidden = view.byText("hidden words here");
  const box = view.rect(
    view.find((element) => element.className.includes("scroller")),
  );
  document.getSelection()?.selectAllChildren(hidden);
  const pieces = view.textSelection()?.pieces ?? [];
  expect(
    pieces.map(({ x, y, width, height }) => [x, y, width, height]),
  ).toEqual([[8, box.y + 5, 170, 5]]);
});

it("moves the handles with a scrolled container", () => {
  const view = open();
  const scroller = view.find((element) =>
    element.className.includes("scroller"),
  );
  const box = view.rect(scroller);
  view.longPressAt(box.x + 5, box.y + 7);
  expect(document.getSelection()?.toString()).toBe("hidden");
  const before = view.textSelection()?.handles ?? [];
  view.scroll(scroller, 0, 3);
  const after = view.textSelection()?.handles ?? [];
  expect(after.map(([x, y]) => [x, y])).toEqual(
    before.map(([x, y]) => [x, y - 3]),
  );
  expect(view.selectionPaint()[0]).toMatchObject({ y: box.y + 2 });
});

it("paints every frame's selection, with Chromium's inactive colors outside the focused document", async () => {
  const view = open();
  const frame = document.createElement("iframe");
  frame.srcdoc =
    '<body style="margin:0"><p id="t">plain</p><p id="u">styled</p><style>#u::selection { background: rgb(0, 128, 0); color: white; }</style></body>';
  await new Promise((resolve) => {
    frame.addEventListener("load", resolve);
    document.body.append(frame);
  });
  const inner = frame.contentDocument!;
  inner.getSelection()?.selectAllChildren(inner.body);
  const main = document.querySelector("p") as HTMLElement;
  document.getSelection()?.selectAllChildren(main);
  await changes();
  const colors = (): Array<[string, string]> =>
    view.selectionPaint().map(({ kind, color }) => [kind, color]);
  const inactive = [
    ["background", "rgb(200, 200, 200)"],
    ["text", "rgb(50, 50, 50)"],
    ["background", "rgb(0, 128, 0)"],
    ["text", "rgb(255, 255, 255)"],
  ];
  expect(colors()).toEqual(
    expect.arrayContaining([
      ...inactive,
      ["background", "rgba(51, 181, 229, 0.4)"],
    ]),
  );
  document.getSelection()?.removeAllRanges();
  await changes();
  expect(colors()).toEqual(inactive);
  frame.remove();
  await changes();
  expect(view.textSelection()).toBeNull();
});

it("paints a space for a line break the selection crosses, as Chromium does", () => {
  const view = open();
  const first = view.byText("alpha beta gamma").firstChild;
  const second = view.byText("red text").firstChild;
  if (first == null || second == null) throw new Error("no text");
  document.getSelection()?.setBaseAndExtent(first, 6, second, 3);
  const box = view.rect(view.byText("alpha beta gamma"));
  const [crossed] = view.selectionPaint();
  expect(crossed).toMatchObject({ x: 68, y: box.y, width: 110 });
  selectText(view, "alpha beta gamma", 6, 16);
  expect(view.selectionPaint()[0]).toMatchObject({ x: 68, width: 100 });
});
