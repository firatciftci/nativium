import { expect, it } from "vitest";
import type { AXNode, ReaderElement, ReaderTree } from "#a11y";
import type { Headless } from "@nativium/core/headless";
import { decode, readerMismatches, walk } from "#a11y";
import { installWindow } from "#dom/window";
import { a11yChanges, internals, nodeIdOf, roles } from "#headless-internals";
import { flush } from "#renderer";
import { launch } from "@nativium/core/headless";
import A11y from "./fixtures/A11y.ts";
import Actions from "./fixtures/Actions.ts";
import Reading from "./fixtures/Reading.ts";
import Title from "./fixtures/Title.ts";

installWindow();

type App = Headless;

function byClass(app: App, name: string): HTMLElement {
  return app.find((element) =>
    (element.getAttribute("class") ?? "").split(" ").includes(name),
  );
}

function text(id: number, name: string): AXNode {
  return { id, role: "StaticText", kind: "text", name };
}

function named(root: AXNode, role: string, name: string): AXNode {
  for (const node of walk(root)) {
    if (node.role === role && node.name === name) return node;
  }
  throw new Error(`no ${role} named ${name}`);
}

it("exposes roles, names, states, and viewport rects on the headless host", async () => {
  const app = launch(A11y);
  const root = app.a11y();
  expect(root.role).toBe("RootWebArea");
  const save = named(root, "button", "Save 0");
  expect(save.focusable).toBe(true);
  expect(save.rect?.width).toBeGreaterThan(0);
  const volume = named(root, "slider", "Volume");
  expect([volume.valuemin, volume.valuemax, volume.valuenow]).toEqual([
    0, 10, 4,
  ]);
  expect(named(root, "button", "Menu").expanded).toBe(false);
  expect(named(root, "DisclosureTriangle", "More").expanded).toBe(false);
  const texts = [...walk(root)].map((node) => node.name);
  expect(texts).not.toContain("Hidden body");
  await app.destroy();
});

it.each([
  ["ios", "field"],
  ["android", "save"],
] as const)(
  "clicks like the platform browser's accessibility action on %s",
  async (profile, focused) => {
    const app = launch(A11y, { profile });
    const field = byClass(app, "field");
    app.tap(field);
    expect(app.act(byClass(app, "save"), "click")).toBe(true);
    expect(app.text(byClass(app, "log"))).toBe(
      "pointerdown mousedown pointerup mouseup click",
    );
    expect(app.focused()).toBe(byClass(app, focused));
    expect(named(app.a11y(), "button", "Save 1")).toBeDefined();
    await app.destroy();
  },
);

it("steps ranges, sets values, and toggles disclosure", async () => {
  const app = launch(A11y);
  expect(app.act(byClass(app, "volume"), "increment")).toBe(true);
  expect(app.text(byClass(app, "volume-value"))).toBe("5");
  expect(app.text(byClass(app, "log"))).toBe("input change");
  expect(app.act(byClass(app, "field"), "setValue", "typed")).toBe(true);
  expect(app.text(byClass(app, "note"))).toBe("typed");
  const summary = byClass(app, "more").firstElementChild;
  if (summary == null) throw new Error("summary missing");
  expect(app.act(summary, "expand")).toBe(true);
  expect(named(app.a11y(), "DisclosureTriangle", "More").expanded).toBe(true);
  expect(app.act(summary, "collapse")).toBe(true);
  expect(named(app.a11y(), "DisclosureTriangle", "More").expanded).toBe(false);
  await app.destroy();
});

it("sets a value the way an edit does, past a setter defined on the element", async () => {
  const app = launch(A11y);
  const field = byClass(app, "field") as HTMLInputElement;
  const native = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(field) as object,
    "value",
  );
  const tracked: Array<string> = [];
  Object.defineProperty(field, "value", {
    configurable: true,
    get: () => native?.get?.call(field) as string,
    set: (next: string) => {
      tracked.push(next);
      native?.set?.call(field, next);
    },
  });
  expect(app.act(field, "setValue", "typed")).toBe(true);
  expect(tracked).toEqual([]);
  expect(field.value).toBe("typed");
  await app.destroy();
});

it("reports only changed nodes after an update", async () => {
  const app = launch(A11y);
  a11yChanges(app);
  expect(a11yChanges(app).nodes.size).toBe(0);
  const menu = byClass(app, "menu");
  app.act(menu, "expand");
  const update = a11yChanges(app);
  expect(update.full).toBe(false);
  expect([...update.nodes.values()].map((node) => node.role)).toEqual([
    "button",
  ]);
  expect(update.nodes.get(nodeIdOf(menu))?.expanded).toBe(true);
  await app.destroy();
});

it("orders focus like sequential navigation in Chromium", async () => {
  const app = launch(A11y);
  expect(
    app
      .focusOrder()
      .map((element) => element.getAttribute("class") ?? element.localName),
  ).toEqual(["field", "save", "volume", "menu", "summary"]);
  await app.destroy();
});

it("names the element each platform screen reader presents", async () => {
  const app = launch(A11y);
  const root = app.a11y();
  expect(named(root, "button", "Save 0").kind).toBe("button");
  expect(named(root, "slider", "Volume").kind).toBe("adjustable");
  expect(named(root, "textbox", "Field").kind).toBe("textField");
  expect(named(root, "StaticText", "4").kind).toBe("text");
  expect(root.kind).toBeUndefined();
  await app.destroy();
});

it("moves focus in the core's focus order with Tab and marks it focus-visible", async () => {
  const app = launch(A11y);
  expect(app.tab()).toBe(true);
  expect(app.focused()).toBe(byClass(app, "field"));
  expect(app.tab()).toBe(true);
  const save = byClass(app, "save");
  expect(app.focused()).toBe(save);
  expect(save.matches(":focus-visible")).toBe(true);
  expect(app.tab(true)).toBe(true);
  expect(app.focused()).toBe(byClass(app, "field"));
  await app.destroy();
});

it("sends Escape to the focused element", async () => {
  const app = launch(A11y);
  const save = byClass(app, "save");
  const keys: Array<string> = [];
  save.addEventListener("keydown", (event) => {
    keys.push(Reflect.get(event, "key"));
    event.preventDefault();
  });
  app.act(save, "focus");
  expect(app.act(save, "escape")).toBe(true);
  expect(keys).toEqual(["Escape"]);
  await app.destroy();
});

it("offers a context menu and aria-actions as accessibility actions", async () => {
  const app = launch(Actions);
  const withMenu = (): Array<AXNode> =>
    [...walk(app.a11y())].filter((node) =>
      (node.actions ?? []).includes("showContextMenu"),
    );
  expect(withMenu().map((node) => node.role)).toEqual(["generic"]);
  expect(app.act(byClass(app, "card"), "showContextMenu")).toBe(true);
  expect(app.text(byClass(app, "log"))).toBe("menu 2");
  app.tap(byClass(app, "toggle"));
  expect(withMenu()).toEqual([]);
  expect(app.act(byClass(app, "card"), "showContextMenu")).toBe(false);
  let message: AXNode | undefined;
  for (const node of walk(app.a11y()))
    if (node.customActions != null) message = node;
  expect(message?.actions).toContain("customAction");
  expect(message?.customActions?.map((action) => action.name)).toEqual([
    "Reply",
    "Archive",
  ]);
  const archive = message?.customActions?.[1]?.id ?? 0;
  expect(
    app.act(byClass(app, "message"), "customAction", String(archive)),
  ).toBe(true);
  expect(app.text(byClass(app, "log"))).toBe("menu 2 archive");
  const reply = nodeIdOf(app.find((element) => element.id === "reply"));
  expect(app.act(byClass(app, "card"), "customAction", String(reply))).toBe(
    false,
  );
  await app.destroy();
});

it("places the inline SVG children that the tree exposes", async () => {
  const app = launch(Actions);
  const root = app.a11y();
  const chart = app.rect(byClass(app, "chart"));
  const bar = named(root, "graphics-symbol", "Bar");
  const point = named(root, "button", "Point");
  for (const [node, x, y, width, height] of [
    [bar, 10, 10, 20, 30],
    [point, 50, 5, 20, 20],
  ] as const) {
    expect(node.rect?.x).toBeCloseTo(chart.x + x, 4);
    expect(node.rect?.y).toBeCloseTo(chart.y + y, 4);
    expect(node.rect?.width).toBe(width);
    expect(node.rect?.height).toBe(height);
  }
  await app.destroy();
});

function platformReader(root: AXNode): ReaderTree {
  const elements: ReaderTree["containers"][number]["elements"] = [];
  const visit = (
    node: AXNode,
    list: number | undefined,
    inherited: Array<string>,
  ): void => {
    const kind = node.kind ?? "none";
    const own = [
      ...((node.actions ?? []).includes("showContextMenu")
        ? ["Show Menu"]
        : []),
      ...(node.customActions ?? []).map((action) => action.name),
    ];
    const actions = own.length > 0 ? own : inherited;
    if (kind !== "none" && (kind !== "text" || (node.name ?? "") !== "")) {
      elements.push({
        id: node.id,
        kind,
        label: node.name ?? "",
        ...(list != null && { list }),
        ...(actions.length > 0 && { actions }),
        frame: [0, 0, 0, 0],
      });
      return;
    }
    const inner = ["list", "listbox", "menu"].includes(node.role)
      ? node.id
      : list;
    const children = node.children ?? [];
    for (const child of children) visit(child, inner, actions);
  };
  visit(root, undefined, []);
  const next = elements.map((element) => element.id);
  return {
    active: true,
    title: root.name ?? "",
    containers: [{ surface: 0, elements, next, previous: next.toReversed() }],
  };
}

it("checks the platform's reading order, list containers, and actions", async () => {
  const app = launch(Reading);
  const root = app.a11y();
  const reader = platformReader(root);
  expect(readerMismatches(root, reader)).toEqual([]);
  const [container] = reader.containers;
  if (container == null) throw new Error("no container");
  const elements = container.elements;
  const labels = elements.map((element) => element.label);
  expect(labels).toEqual([
    "Inbox",
    "First",
    "Second",
    "Third",
    "Nested",
    "Compose",
    "Draft",
    "Archive",
  ]);
  const lists = new Set(elements.map((element) => element.list));
  expect(lists.size).toBe(3);
  const next = container.next ?? [];
  container.next = [next[0] ?? 0, next[2] ?? 0, next[1] ?? 0, ...next.slice(3)];
  container.previous = container.next.toReversed();
  const second = elements[2];
  if (second != null) delete second.list;
  const draft = elements[6];
  if (draft != null) delete draft.actions;
  expect(readerMismatches(root, reader)).toEqual([
    `link "Second" has list undefined on the screen reader, not ${elements[1]?.list}`,
    'text "Draft" has action count 0 on the screen reader, not 1',
    'swiping forward reaches link "Second" where the document has text "First"',
  ]);
  container.previous = next;
  expect(readerMismatches(root, reader)).toContain(
    "swiping back doesn't retrace the forward order",
  );
  await app.destroy();
});

it("names the root after the document title, as Chromium does", async () => {
  const app = launch(Title);
  expect(app.a11y().name).toBe("Inbox (0)");
  app.tap(byClass(app, "more"));
  expect(app.a11y().name).toBe("Inbox (1)");
  document.title = "Archive";
  const root = app.a11y();
  expect(root.name).toBe("Archive");
  const reader = platformReader(root);
  expect(readerMismatches(root, reader)).toEqual([]);
  reader.title = "Inbox (1)";
  expect(readerMismatches(root, reader)).toEqual([
    'the screen reader titles the screen "Inbox (1)", not "Archive"',
  ]);
  await app.destroy();
});

it("compares text trimmed, and skips whitespace-only text, when the screen reader trims it as Safari does", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [
      { id: 2, role: "StaticText", kind: "text", name: " " },
      { id: 3, role: "StaticText", kind: "text", name: " Checked box" },
    ],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    trimsText: true,
    containers: [
      {
        surface: 0,
        elements: [
          { id: 3, kind: "text", label: "Checked box", frame: [0, 0, 0, 0] },
        ],
        next: [3],
        previous: [3],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
  expect(readerMismatches(root, { ...reader, trimsText: false })).not.toEqual(
    [],
  );
});

it("presents a role with only text inside as one element when the screen reader collapses text, as Chrome on Android does", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [
      {
        id: 2,
        role: "paragraph",
        name: "",
        children: [
          { id: 3, role: "StaticText", kind: "text", name: "Mixed " },
          {
            id: 4,
            role: "emphasis",
            name: "",
            children: [
              { id: 5, role: "StaticText", kind: "text", name: "emphasis" },
            ],
          },
        ],
      },
    ],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    collapsesText: true,
    containers: [
      {
        surface: 0,
        elements: [
          { id: 3, kind: "text", label: "Mixed ", frame: [0, 0, 0, 0] },
          { id: 4, kind: "none", label: "emphasis", frame: [0, 0, 0, 0] },
        ],
        next: [3, 4],
        previous: [4, 3],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
  expect(
    readerMismatches(root, { ...reader, collapsesText: false }),
  ).not.toEqual([]);
});

it("presents a list marker as its own element and keeps its item apart when the screen reader collapses text, as Chrome on Android does", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [
      {
        id: 2,
        role: "list",
        name: "",
        children: [
          {
            id: 3,
            role: "listitem",
            name: "",
            children: [
              { id: 4, role: "ListMarker", name: "• " },
              { id: 5, role: "StaticText", kind: "text", name: "Bullet" },
            ],
          },
        ],
      },
    ],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    collapsesText: true,
    containers: [
      {
        surface: 0,
        elements: [
          { id: 4, kind: "none", label: "• ", frame: [0, 0, 0, 0], list: 2 },
          {
            id: 5,
            kind: "text",
            label: "Bullet",
            frame: [0, 0, 0, 0],
            list: 2,
          },
        ],
        next: [4, 5],
        previous: [5, 4],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
});

it("keeps a modal dialog focusable but not clickable, as Chrome does", async () => {
  const app = launch(Title);
  document.body.innerHTML =
    '<dialog><div tabindex="0">Card</div><button>Close</button></dialog>';
  document.querySelector("dialog")?.showModal();
  const actions = (role: string): Array<string> => {
    for (const node of walk(app.a11y()))
      if (node.role === role) return node.actions ?? [];
    return [];
  };
  expect(actions("dialog")).toContain("focus");
  expect(actions("dialog")).not.toContain("click");
  expect(actions("button")).toContain("click");
  expect(actions("generic")).toContain("click");
  await app.destroy();
});

it("marks only the root of an editing host as editable and gives a focusable separator its value, as Chrome does", () => {
  const app = launch(Title);
  document.body.innerHTML =
    '<div contenteditable="true" aria-label="Note">Some <b>bold</b> text</div><div role="separator" tabindex="0" aria-valuenow="30" aria-label="Resizer"></div><div role="separator" aria-label="Divider"></div>';
  const nodes = [...walk(app.a11y())];
  const editable = nodes.filter((node) => node.editable === true);
  expect(editable.map((node) => node.name)).toEqual(["Note"]);
  const separators = nodes.filter(
    (node) => node.role === "separator" || node.role === "splitter",
  );
  expect(separators.map((node) => [node.name, node.valuenow])).toEqual([
    ["Resizer", 30],
    ["Divider", undefined],
  ]);
});

it("presents a list item as one element followed by its marker without the list suffix, as Safari on iOS does", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [
      {
        id: 2,
        role: "list",
        name: "",
        children: [
          {
            id: 3,
            role: "listitem",
            name: "",
            listItem: true,
            children: [
              { id: 4, role: "ListMarker", name: "1. " },
              { id: 5, role: "StaticText", kind: "text", name: "Number one" },
            ],
          },
        ],
      },
    ],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    trimsText: true,
    containers: [
      {
        surface: 0,
        elements: [
          {
            id: 3,
            kind: "none",
            label: "Number one",
            frame: [0, 0, 0, 0],
            list: 2,
          },
          { id: 4, kind: "none", label: "1", frame: [0, 0, 0, 0], list: 2 },
        ],
        next: [3, 4],
        previous: [4, 3],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
});

function listed(id: number, kind: string, label: string): ReaderElement {
  return { id, kind, label, frame: [0, 0, 0, 0], list: 2 };
}

it("labels a list item that holds an article with the text under it and keeps the article's elements, as Safari on iOS does", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [
      {
        id: 2,
        role: "list",
        name: "",
        children: [
          {
            id: 3,
            role: "listitem",
            name: "",
            listItem: true,
            children: [
              {
                id: 4,
                role: "article",
                name: "",
                children: [
                  text(5, "Pia Park"),
                  {
                    id: 6,
                    role: "button",
                    kind: "button",
                    name: "Like",
                    focusable: true,
                    actions: ["click", "focus"],
                  },
                  {
                    id: 7,
                    role: "generic",
                    name: "0 replies",
                    nameFrom: "attribute",
                    children: [text(8, "↩ 0")],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    trimsText: true,
    containers: [
      {
        surface: 0,
        elements: [
          listed(3, "none", "Pia Park 0 replies"),
          listed(5, "text", "Pia Park"),
          listed(6, "button", "Like"),
          listed(8, "text", "↩ 0"),
        ],
        next: [3, 5, 6, 8],
        previous: [8, 6, 5, 3],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
});

it("keeps a heading that holds a link as a container when the screen reader collapses text, as Chrome on Android does", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [
      {
        id: 2,
        role: "heading",
        kind: "heading",
        name: "Linked heading",
        children: [
          {
            id: 3,
            role: "link",
            kind: "link",
            name: "Linked heading",
            focusable: true,
            actions: ["click", "focus"],
            children: [text(4, "Linked heading")],
          },
        ],
      },
    ],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    collapsesText: true,
    containers: [
      {
        surface: 0,
        elements: [
          { id: 3, kind: "link", label: "Linked heading", frame: [0, 0, 0, 0] },
        ],
        next: [3],
        previous: [3],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
});

it("joins a paragraph's text runs and a label's text into one element when the screen reader collapses text, as Chrome on Android does", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [
      {
        id: 2,
        role: "paragraph",
        name: "",
        children: [text(3, "Split "), text(4, "across "), text(5, "spans")],
      },
      { id: 6, role: "LabelText", name: "", children: [text(7, "Label for")] },
      { id: 8, role: "paragraph", name: "", children: [text(9, "Alone")] },
    ],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    collapsesText: true,
    containers: [
      {
        surface: 0,
        elements: [
          {
            id: 2,
            kind: "none",
            label: "Split across spans",
            frame: [0, 0, 0, 0],
          },
          { id: 6, kind: "none", label: "Label for", frame: [0, 0, 0, 0] },
          { id: 9, kind: "text", label: "Alone", frame: [0, 0, 0, 0] },
        ],
        next: [2, 6, 9],
        previous: [9, 6, 2],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
});

it("presents a label with only text, a native list box, and an image inside a link as Safari on iOS does, and keeps an ARIA list item as text", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [
      { id: 2, role: "LabelText", name: "", children: [text(3, "Label for")] },
      {
        id: 4,
        role: "listbox",
        name: "Colors",
        children: [
          {
            id: 5,
            role: "option",
            kind: "option",
            name: "Red",
            selected: true,
          },
        ],
      },
      {
        id: 6,
        role: "list",
        name: "",
        ariaRole: true,
        children: [
          {
            id: 7,
            role: "listitem",
            name: "",
            ariaRole: true,
            children: [text(8, "ARIA item")],
          },
        ],
      },
      {
        id: 9,
        role: "link",
        kind: "link",
        name: "Linked image",
        children: [
          { id: 10, role: "image", kind: "image", name: "Linked image" },
        ],
      },
    ],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    trimsText: true,
    containers: [
      {
        surface: 0,
        elements: [
          { id: 2, kind: "none", label: "Label for", frame: [0, 0, 0, 0] },
          { id: 4, kind: "none", label: "Colors", frame: [0, 0, 0, 0] },
          {
            id: 8,
            kind: "text",
            label: "ARIA item",
            frame: [0, 0, 0, 0],
            list: 6,
          },
          { id: 9, kind: "link", label: "Linked image", frame: [0, 0, 0, 0] },
          { id: 10, kind: "image", label: "Linked image", frame: [0, 0, 0, 0] },
        ],
        next: [2, 4, 8, 9, 10],
        previous: [10, 9, 8, 4, 2],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
});

it("names an unnamed image or link by the last segment of its URL when the screen reader collapses text, as Chrome on Android does", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [
      {
        id: 2,
        role: "image",
        kind: "image",
        name: "",
        url: "https://example.com/photos/cat.png",
      },
      { id: 3, role: "link", kind: "link", name: "", url: "/docs/" },
    ],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    collapsesText: true,
    containers: [
      {
        surface: 0,
        elements: [
          { id: 2, kind: "image", label: "cat", frame: [0, 0, 0, 0] },
          { id: 3, kind: "link", label: "docs", frame: [0, 0, 0, 0] },
        ],
        next: [2, 3],
        previous: [3, 2],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
});

it("accepts text that the platform stitches into one element, as Safari does", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    children: [text(2, "Alpha "), text(3, "beta")],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    containers: [
      {
        surface: 0,
        elements: [
          {
            id: 2,
            kind: "text",
            label: "Alpha beta",
            stitched: true,
            members: [3],
            frame: [0, 0, 0, 0],
          },
          {
            id: 2,
            kind: "text",
            label: "Alpha",
            extra: true,
            frame: [0, 0, 0, 0],
          },
        ],
        next: [2, 0],
        previous: [0, 2],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
  const [container] = reader.containers;
  if (container?.elements[0] != null) delete container.elements[0].members;
  expect(readerMismatches(root, reader)).toEqual([
    'text "beta" is missing from the screen reader tree',
    'swiping forward reaches the end where the document has text "beta"',
  ]);
});

function stop(): void {}

function shadowButton(body: HTMLElement): () => void {
  const host = document.createElement("div");
  body.append(host);
  host.attachShadow({ mode: "open" }).innerHTML = "<button>Count</button>";
  return stop;
}

it("puts accessibility focus on a focused control inside a shadow root", async () => {
  const app = launch(shadowButton, { profile: "android" });
  const button = document
    .querySelector("div")
    ?.shadowRoot?.querySelector("button");
  if (button == null) throw new Error("the shadow root has no button");
  expect(app.act(button, "click")).toBe(true);
  expect(a11yChanges(app).focus).toBe(nodeIdOf(button));
  await app.destroy();
});

function addForm(body: HTMLElement): () => void {
  body.innerHTML = `<details open><summary>More</summary><fieldset><button id="add">Add</button></fieldset></details>`;
  return stop;
}

it.each<[string, (button: HTMLButtonElement) => void, boolean]>([
  ["disables it", (button) => (button.disabled = true), false],
  [
    "disables its fieldset",
    (button) => button.closest("fieldset")?.setAttribute("disabled", ""),
    false,
  ],
  ["makes it inert", (button) => button.setAttribute("inert", ""), false],
  [
    "makes its parent inert",
    (button) => button.parentElement?.setAttribute("inert", ""),
    false,
  ],
  [
    "makes it invisible",
    (button) => (button.style.visibility = "hidden"),
    false,
  ],
  [
    "makes it invisible around a visible part",
    (button) => {
      button.innerHTML = `<span style="visibility: visible">Added</span>`;
      button.style.visibility = "hidden";
    },
    false,
  ],
  ["stops showing it", (button) => (button.style.display = "none"), false],
  [
    "closes the details around it",
    (button) => button.closest("details")?.removeAttribute("open"),
    false,
  ],
  [
    "says it's disabled only to assistive technology",
    (button) => (button.ariaDisabled = "true"),
    true,
  ],
  ["changes its text", (button) => (button.textContent = "Added"), true],
])(
  "gives accessibility focus to a clicked button as the page's next frame will, when the click %s",
  async (_, change, isKept) => {
    const app = launch(addForm, { profile: "android" });
    const button = document.querySelector<HTMLButtonElement>("#add")!;
    const page = a11yChanges(app).focus;
    let before: { isActive: boolean; focus: number } | undefined;
    button.addEventListener("click", () => {
      change(button);
      flush();
      before = {
        isActive: document.activeElement === button,
        focus: decode(internals(app).core.a11yChanges(), roles).focus,
      };
    });
    expect(app.act(button, "click")).toBe(true);
    expect(before).toEqual({
      isActive: true,
      focus: isKept ? nodeIdOf(button) : page,
    });
    expect(document.activeElement === button).toBe(isKept);
    await app.destroy();
  },
);

function editors(body: HTMLElement): () => void {
  body.innerHTML = `<div contenteditable="true" role="textbox"><div>// sum</div><div style="white-space: pre">  return a;</div><div>}<br>end</div></div><div contenteditable="true"><h2>Title</h2><ul><li><p>one</p></li></ul><p>two</p></div>`;
  return stop;
}

it("gives an editing host the value Chromium's innerText gives it", async () => {
  const app = launch(editors);
  const values = [...walk(app.a11y())]
    .filter((node) => node.editable === true)
    .map((node) => node.value);
  expect(values).toEqual([
    "// sum\n  return a;\n}\nend",
    "Title\n\n• one\n\ntwo",
  ]);
  await app.destroy();
});

it("presents an empty focusable generic as a reading stop when the screen reader collapses text, as Chrome on Android does", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [
      { id: 2, role: "generic", name: "", focusable: true, children: [] },
      { id: 3, role: "generic", name: "", children: [] },
    ],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    collapsesText: true,
    containers: [
      {
        surface: 0,
        elements: [{ id: 2, kind: "none", label: "", frame: [0, 0, 0, 0] }],
        next: [2],
        previous: [2],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
  const container = reader.containers[0];
  if (container != null) container.elements = [];
  expect(readerMismatches(root, reader)).toEqual([
    ' "" is missing from the screen reader tree',
  ]);
});

it("leaves an unnamed graphics symbol out of a screen reader that collapses text, as Chrome on Android does", () => {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [
      { id: 2, role: "graphics-symbol", kind: "image", name: "", children: [] },
      { id: 3, role: "StaticText", kind: "text", name: "End" },
    ],
  };
  const reader: ReaderTree = {
    active: true,
    title: "",
    collapsesText: true,
    containers: [
      {
        surface: 0,
        elements: [{ id: 3, kind: "text", label: "End", frame: [0, 0, 0, 0] }],
        next: [3],
        previous: [3],
      },
    ],
  };
  expect(readerMismatches(root, reader)).toEqual([]);
});

function labelOf(url: string): string | undefined {
  const root: AXNode = {
    id: 1,
    role: "RootWebArea",
    name: "",
    children: [{ id: 2, role: "image", kind: "image", name: "", url }],
  };
  const reader: ReaderTree = {
    active: true,
    collapsesText: true,
    containers: [
      {
        surface: 0,
        elements: [{ id: 2, kind: "image", label: "?", frame: [0, 0, 0, 0] }],
      },
    ],
  };
  const [problem = ""] = readerMismatches(root, reader);
  return /label "\?" on the screen reader, not "(.*)"/.exec(problem)?.[1];
}

it("names an unnamed image after the last segment of its URL, however many slashes surround it", () => {
  expect(labelOf("https://a.test/icons/cart.svg")).toBe("cart");
  expect(labelOf("https://a.test/icons//")).toBe("icons");
  expect(labelOf("cart.min.svg/")).toBe("cart.min");
  expect(labelOf("cart")).toBe("cart");
  expect(labelOf("///")).toBe("");
  const begun = performance.now();
  expect(labelOf(`https://a.test/${"/".repeat(300_000)}cart.svg`)).toBe("cart");
  expect(performance.now() - begun).toBeLessThan(2000);
});
