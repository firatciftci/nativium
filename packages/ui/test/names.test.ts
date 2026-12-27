import "./setup.ts";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { pointer } from "@nativium/core/internal/headless";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import type { Elements } from "@nativium/ui";

const registered = vi.spyOn(customElements, "define");
const hasDispatched = vi.spyOn(EventTarget.prototype, "dispatchEvent");
await import("@nativium/ui");
const { PLACEMENTS } = await import("../src/anchored.ts");
const { CLOSED_BY } = await import("../src/dialog.ts");
const { NativeElement } = await import("../src/native-element.ts");
const { PRIORITIES } = await import("../src/navigation-bar.ts");
const DEFINED = registered.mock.calls.map(([name]) => name);

type Tag = keyof Elements;
type Sample = boolean | number | string;
type Kind = "method" | "property";
type Attributes<Name extends Tag> = Elements[Name]["attributes"];

type Members<Name extends Tag> =
  | Exclude<
      keyof Elements[Name]["element"],
      keyof HTMLElement | keyof Attributes<Name> | `${string}Callback`
    >
  | keyof Elements[Name]["properties"];

type Enumerated<Name extends Tag> = {
  [Attribute in keyof Attributes<Name>]: [Attributes<Name>[Attribute]] extends [
    string,
  ]
    ? string extends Attributes<Name>[Attribute]
      ? never
      : Attribute
    : never;
}[keyof Attributes<Name>];

type Stage = { app: Headless; element: HTMLElement };

type Names = {
  [Name in Tag]: {
    attributes: Record<keyof Attributes<Name>, Sample>;
    values: {
      [Attribute in Enumerated<Name>]: ReadonlyArray<
        Attributes<Name>[Attribute]
      >;
    };
    members: Record<Members<Name>, Kind>;
    internal: ReadonlyArray<string>;
    events: Record<keyof Elements[Name]["events"], true>;
    states: ReadonlyArray<string>;
    slots: ReadonlyArray<string>;
    parts: ReadonlyArray<string>;
    commands: ReadonlyArray<string>;
    markup: string;
    steps: ReadonlyArray<(stage: Stage) => void>;
  };
};

function click({ element }: Stage): void {
  element.click();
}

function pick({ element }: Stage): void {
  const menu = document.createElement("nv-menu");
  element.replaceWith(menu);
  menu.append(element);
  element.click();
}

function set(name: string, value: unknown): (stage: Stage) => void {
  return ({ element }) => {
    Reflect.set(element, name, value);
  };
}

function press({ app }: Stage, key: string): void {
  app
    .find((each) => each.localName === "input")
    .dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
}

function drag(type: string): (stage: Stage) => void {
  return ({ app, element }) => {
    const handle = element.shadowRoot?.querySelector('[part~="handle"]');
    if (handle != null) pointer(app, handle, type);
  };
}

const none = {
  members: {},
  internal: [],
  values: {},
  states: [],
  commands: [],
};
const toggled = { beforetoggle: true, toggle: true } as const;
const toggles = [set("open", true), set("open", false)];
const closed = { ...toggled, cancel: true, close: true } as const;
const presents = ["updated", "viewProps", "wantsView"];
const menu = [
  ...presents,
  "checked",
  "initial",
  "itemSelector",
  "items",
  "mode",
  "perform",
  "popup",
];
const opens = { show: "method", close: "method", toggle: "method" } as const;
const validates = {
  form: "property",
  validity: "property",
  willValidate: "property",
  checkValidity: "method",
} as const;

const item = {
  ...none,
  attributes: {
    disabled: true,
    keepOpen: true,
    label: "Copy",
    destructive: true,
  },
  events: { click: true },
  slots: [],
  parts: [],
  steps: [pick],
} as const;

const checkable = {
  ...item,
  attributes: { ...item.attributes, checked: true },
  events: { click: true, change: true },
} as const;

const anchored = {
  attributes: {
    open: true,
    htmlFor: "button",
    placement: "top-start",
    distance: 8,
    skidding: 4,
  },
  values: {
    placement: [
      "top",
      "top-start",
      "top-end",
      "bottom",
      "bottom-start",
      "bottom-end",
      "left",
      "left-start",
      "left-end",
      "right",
      "right-start",
      "right-end",
    ],
  },
  members: opens,
  internal: presents,
  events: toggled,
  states: [],
  slots: [""],
  parts: ["popover"],
  commands: ["--show", "--close", "--toggle"],
  markup: "",
  steps: toggles,
} as const;

const dialog = {
  attributes: { open: true, closedBy: "none" },
  values: { closedBy: ["any", "closerequest", "none"] },
  members: { ...opens, returnValue: "property", requestClose: "method" },
  internal: [
    ...presents,
    "defaultClosedBy",
    "isModal",
    "presentation",
    "request",
    "snapped",
  ],
  events: closed,
  states: [],
  slots: [""],
  parts: ["dialog"],
  commands: ["--show", "--close", "--request-close", "--toggle"],
  markup: "",
  steps: [
    set("open", true),
    ({ element }: Stage): void => {
      (element as HTMLElementTagNameMap["nv-dialog"]).requestClose();
    },
  ],
} as const;

const NAMES = {
  "nv-alertdialog": dialog,
  "nv-bar-item": {
    ...none,
    attributes: {
      slot: "leading",
      symbol: "trash",
      priority: "high",
      disabled: true,
    },
    values: {
      slot: ["leading", "trailing"],
      priority: ["high", "auto", "low"],
    },
    events: { click: true },
    slots: [],
    parts: [],
    markup: "",
    steps: [click],
  },
  "nv-combobox": {
    ...none,
    attributes: {
      open: true,
      htmlFor: "input",
      name: "country",
      value: "tr",
      required: true,
    },
    members: validates,
    events: { ...toggled, input: true, change: true },
    states: ["active"],
    slots: [""],
    parts: ["listbox"],
    markup: "<option>One</option>",
    steps: [
      (stage) => {
        press(stage, "ArrowDown");
      },
      (stage) => {
        press(stage, "Enter");
      },
    ],
  },
  "nv-dialog": dialog,
  "nv-link-preview": anchored,
  "nv-menu": {
    ...none,
    attributes: { open: true, htmlFor: "button", context: true },
    members: opens,
    internal: menu,
    events: toggled,
    slots: [""],
    parts: ["menu"],
    markup: "",
    steps: toggles,
  },
  "nv-menuitem": { ...item, markup: "Copy" },
  "nv-menuitemcheckbox": { ...checkable, markup: "Bold" },
  "nv-menuitemradio": { ...checkable, markup: "Small" },
  "nv-navigation-bar": {
    ...none,
    attributes: { heading: "Inbox", subheading: "3 unread", backHidden: true },
    internal: ["skeleton", "updated", "viewProps"],
    events: { back: true },
    slots: ["", "leading", "trailing"],
    parts: [
      "bar",
      "back",
      "leading",
      "title",
      "heading",
      "subheading",
      "trailing",
    ],
    markup: "",
    steps: [
      ({ element }) => {
        element.shadowRoot?.querySelector("button")?.click();
      },
    ],
  },
  "nv-popover": anchored,
  "nv-select": {
    ...none,
    attributes: {
      open: true,
      htmlFor: "button",
      name: "size",
      value: "large",
      multiple: true,
      required: true,
      disabled: true,
    },
    members: {
      ...opens,
      ...validates,
      options: "property",
      selectedOptions: "property",
      values: "property",
    },
    internal: menu,
    events: { ...toggled, input: true, change: true },
    slots: [""],
    parts: ["listbox"],
    markup: "<option>One</option>",
    steps: [
      set("open", true),
      ({ element }) => {
        element.querySelector("option")?.click();
      },
    ],
  },
  "nv-sheet": {
    ...dialog,
    attributes: {
      ...dialog.attributes,
      snapPoints: "148px 1",
      snapPoint: "1",
      nonModal: true,
      backdropFrom: "148px",
    },
    events: { ...closed, snap: true },
    states: ["dragging"],
    parts: ["handle", "dialog"],
    steps: [
      set("snapPoints", "1px 1"),
      set("open", true),
      drag("pointerdown"),
      drag("pointerup"),
      ({ element }) => {
        (element as HTMLElementTagNameMap["nv-sheet"]).requestClose();
      },
    ],
  },
  "nv-submenu": {
    ...none,
    attributes: {},
    events: {},
    slots: [],
    parts: [],
    markup: "",
    steps: [],
  },
  "nv-tooltip": { ...anchored, parts: ["tooltip"] },
} satisfies Names;

const PATHS = [
  ".",
  "./dialog",
  "./sheet",
  "./popover",
  "./tooltip",
  "./link-preview",
  "./menu",
  "./select",
  "./combobox",
  "./alertdialog",
  "./navigation-bar",
  "./element",
  "./elements.css",
  "./baseline.css",
  "./svelte",
  "./preact",
  "./package.json",
];
const CODE = {
  closedBy: CLOSED_BY,
  placement: PLACEMENTS,
  priority: PRIORITIES,
};
const COMMANDS: Record<string, [boolean, boolean]> = {
  "--show": [false, true],
  "--close": [true, false],
  "--request-close": [true, false],
  "--toggle": [false, true],
};
const UNREFLECTED = new Set(["slot", "value"]);
const TABLE = Object.entries<Names[Tag]>(NAMES);
const apps: Array<Headless> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

function attributeOf(name: string): string {
  return name === "htmlFor" ? "for" : name.toLowerCase();
}

function written(sample: Sample): string {
  return sample === true ? "" : String(sample);
}

function create(tag: string, attributes = "", markup = ""): Stage {
  const app = launch((body) => {
    body.innerHTML = `<style>${tag} { appearance: base }</style><button command="${/command="(.*)"/.exec(attributes)?.[1] ?? ""}" commandfor="it"></button><input id="input"><${tag} id="it" ${attributes}>${markup}</${tag}>`;
  });
  apps.push(app);
  const element = app.find((each) => each.localName === tag);
  if (!(element instanceof HTMLElement))
    throw new TypeError(`${tag} is missing`);
  return { app, element };
}

function prototypesOf(element: HTMLElement): Array<object> {
  const prototypes: Array<object> = [];
  let prototype = Reflect.getPrototypeOf(element);
  while (
    prototype != null &&
    prototype !== HTMLElement.prototype &&
    prototype !== NativeElement.prototype
  ) {
    prototypes.push(prototype);
    prototype = Reflect.getPrototypeOf(prototype);
  }
  return prototypes;
}

async function settle({ app }: Stage): Promise<void> {
  app.settle();
  await new Promise((resolve) => setTimeout(resolve, 20));
  app.settle();
}

it("defines only the elements it lists", () => {
  expect(new Set(DEFINED)).toEqual(new Set(Object.keys(NAMES)));
});

it("keeps the paths that an app imports", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  ) as { exports: Record<string, unknown> };
  expect(Object.keys(manifest.exports)).toEqual(PATHS);
});

it.each(TABLE)("%s keeps its attributes", (tag, { attributes }) => {
  for (const [name, sample] of Object.entries<Sample>(attributes)) {
    const attribute = attributeOf(name);
    expect(attribute).toMatch(/^[a-z]+$/);
    const { element: parsed } = create(tag);
    parsed.setAttribute(attribute, written(sample));
    expect([name, Reflect.get(parsed, name)]).toEqual([name, sample]);
    if (UNREFLECTED.has(name)) continue;
    const spellings = attribute === "for" ? [name] : [name, attribute];
    for (const each of spellings) {
      const { element } = create(tag);
      Reflect.set(element, each, sample);
      expect([each, element.getAttribute(attribute)]).toEqual([
        each,
        written(sample),
      ]);
      Reflect.set(element, each, null);
      expect([each, element.getAttribute(attribute)]).toEqual([each, null]);
    }
  }
  const { element } = create(tag);
  const observed: unknown = Reflect.get(
    element.constructor,
    "observedAttributes",
  );
  const known = new Set(
    Object.keys(attributes).map((name) => attributeOf(name)),
  );
  const extra = Array.isArray(observed)
    ? observed.filter(
        (name: string) =>
          !known.has(name) && !/^(?:aria-|class$|style$|checked$)/.test(name),
      )
    : [];
  expect(extra).toEqual([]);
});

it.each(TABLE)("%s keeps the values of its attributes", (tag, { values }) => {
  for (const [name, all] of Object.entries<ReadonlyArray<string>>(values)) {
    const { element } = create(tag);
    const fallback: unknown = Reflect.get(element, name);
    for (const value of all) {
      element.setAttribute(attributeOf(name), value);
      expect(Reflect.get(element, name)).toBe(value);
    }
    if (!Object.hasOwn(CODE, name)) continue;
    expect(CODE[name as keyof typeof CODE]).toEqual(all);
    expect(all).toContain(fallback);
    for (const value of all) {
      element.setAttribute(attributeOf(name), value.toUpperCase());
      expect(Reflect.get(element, name)).toBe(value);
    }
    for (const value of ["", "nonsense"]) {
      element.setAttribute(attributeOf(name), value);
      expect(Reflect.get(element, name)).toBe(fallback);
    }
  }
});

it.each(TABLE)(
  "%s keeps its properties and methods",
  (tag, { attributes, members, internal }) => {
    const names = Object.keys(attributes).filter((name) => name !== "slot");
    const lowercase = new Set(
      names
        .filter((name) => name !== "htmlFor")
        .map((name) => name.toLowerCase())
        .filter((name) => !names.includes(name)),
    );
    const found: Record<string, string> = {};
    for (const prototype of prototypesOf(create(tag).element)) {
      const own = Object.getOwnPropertyDescriptors(prototype);
      for (const [name, descriptor] of Object.entries(own)) {
        if (name === "constructor" || name.endsWith("Callback")) continue;
        const isSpelling =
          lowercase.has(name) && descriptor.enumerable !== true;
        if (descriptor.get != null)
          found[name] = isSpelling ? "spelling" : "property";
        else found[name] = "method";
      }
    }
    expect(found).toEqual({
      ...Object.fromEntries(names.map((name) => [name, "property"])),
      ...Object.fromEntries(
        Array.from(lowercase, (name) => [name, "spelling"]),
      ),
      ...Object.fromEntries(internal.map((name) => [name, "method"])),
      ...members,
    });
  },
);

it.each(TABLE)("%s keeps its slots and parts", (tag, { slots, parts }) => {
  const root = create(tag).element.shadowRoot;
  const slotted = root?.querySelectorAll("slot") ?? [];
  const named = root?.querySelectorAll("[part]") ?? [];
  expect(new Set(Array.from(slotted, (slot) => slot.name))).toEqual(
    new Set(slots),
  );
  expect(
    new Set(Array.from(named, (part) => part.getAttribute("part"))),
  ).toEqual(new Set(parts));
});

it.each(TABLE)(
  "%s keeps its events and states",
  async (tag, { events, states, markup, steps }) => {
    const stage = create(tag, 'for="input"', markup);
    const { element } = stage;
    const heard = new Set<string>();
    const seen = new Set<string | undefined>();
    for (const type of Object.keys(events))
      element.addEventListener(type, (event) => {
        if (event.target === element) heard.add(type);
        if (type === "back") event.preventDefault();
      });
    hasDispatched.mockClear();
    for (const step of steps) {
      step(stage);
      await settle(stage);
      seen.add(element.dataset.state);
      seen.add(element.querySelector("option")?.dataset.state);
    }
    for (const [index, [event]] of hasDispatched.mock.calls.entries())
      if (hasDispatched.mock.contexts[index] === element) heard.add(event.type);
    seen.delete(undefined);
    expect(heard).toEqual(new Set(Object.keys(events)));
    expect(seen).toEqual(new Set(states));
  },
);

it.each(TABLE)("%s keeps its commands", async (tag, { commands }) => {
  const code = prototypesOf(create(tag).element)
    .map(({ constructor }) => String(constructor))
    .join("\n");
  const found = Array.from(
    code.matchAll(/case ["'](--[\w-]+)["']/g),
    ([, name]) => name,
  );
  expect(new Set(found)).toEqual(new Set(commands));
  for (const command of commands) {
    const stage = create(tag, `command="${command}"`);
    const [before, after] = COMMANDS[command] ?? [false, false];
    Reflect.set(stage.element, "open", before);
    await settle(stage);
    stage.app.find((each) => each.localName === "button").click();
    await settle(stage);
    expect([command, Reflect.get(stage.element, "open")]).toEqual([
      command,
      after,
    ]);
  }
});
