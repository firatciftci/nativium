import type { Host } from "#host";
import type { SNParent } from "#renderer";
import {
  cachedList,
  document,
  documentNodes,
  hasAttributeOn,
  html,
  interfaces,
  nodesOf,
  readAttribute,
  slots,
  SNDocument,
  SNElement,
} from "#renderer";
import { newOperatorError, unsupportedIndex, unsupportedName } from "#web/idl";
import {
  elementCollection,
  HTMLCollection,
  HTMLFormControlsCollection,
  HTMLOptionsCollection,
  NodeList,
  RadioNodeList,
} from "./lists.ts";

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const TOKEN = Symbol("HTMLAllCollection");

function isIndex(key: string | symbol): key is string {
  return typeof key === "string" && /^(?:0|[1-9]\d*)$/.test(key);
}

function* tree(root: SNParent): Generator<SNElement> {
  for (const child of nodesOf(root)) {
    if (!(child instanceof SNElement)) continue;
    yield child;
    yield* tree(child);
  }
}

function Option(...args: Array<unknown>): SNElement {
  const target: unknown = new.target;
  if (target == null) throw newOperatorError("Option");
  const [text, value, defaultSelected, selected] = args;
  const option = document.createElement("option");
  if (text !== undefined && String(text) !== "")
    option.textContent = String(text);
  if (value !== undefined) option.setAttribute("value", String(value));
  const isDefault = Boolean(defaultSelected);
  if (isDefault) option.setAttribute("selected", "");
  option.selected = Boolean(selected);
  return option;
}

function liveCollection(
  root: SNParent,
  isMember: (element: SNElement) => boolean,
): HTMLCollection {
  return elementCollection(() =>
    [...tree(root)].filter((element) => isMember(element)),
  );
}

function isHTML(element: SNElement, ...tags: Array<string>): boolean {
  return (
    slots(element).namespaceURI === HTML_NAMESPACE &&
    tags.includes(slots(element).tag)
  );
}

const ALL_NAMED = [
  "a",
  "button",
  "embed",
  "form",
  "frame",
  "frameset",
  "iframe",
  "img",
  "input",
  "map",
  "meta",
  "object",
  "select",
  "textarea",
];
type AllSource = {
  elements: () => Array<SNElement>;
  named: Map<string, HTMLCollection>;
};

const sources = new WeakMap<object, AllSource>();

function sourceOf(collection: object): AllSource {
  const source = sources.get(collection);
  if (source == null) throw new TypeError("Illegal invocation");
  return source;
}

function* documentTree(owner: SNDocument): Generator<SNElement> {
  for (const child of documentNodes(owner))
    if (child instanceof SNElement) {
      yield child;
      yield* tree(child);
    }
}

function isAllNamed(element: SNElement, name: string): boolean {
  return (
    readAttribute(element, "id") === name ||
    (isHTML(element, ...ALL_NAMED) && readAttribute(element, "name") === name)
  );
}

function allNamed(
  source: AllSource,
  name: string,
): SNElement | HTMLCollection | null {
  if (name === "") return null;
  const found = source
    .elements()
    .filter((element) => isAllNamed(element, name));
  if (found.length < 2) return found[0] ?? null;
  const cached =
    source.named.get(name) ??
    elementCollection(() =>
      source.elements().filter((element) => isAllNamed(element, name)),
    );
  source.named.set(name, cached);
  return cached;
}

function allIndexedOrNamed(
  source: AllSource,
  key: string,
): SNElement | HTMLCollection | null {
  if (isIndex(key)) return source.elements()[Number(key)] ?? null;
  return allNamed(source, key);
}

function allSupportedNames(source: AllSource): Array<string> {
  const names = new Set<string>();
  for (const element of source.elements()) {
    const id = readAttribute(element, "id") ?? "";
    if (id !== "") names.add(id);
    const name = isHTML(element, ...ALL_NAMED)
      ? (readAttribute(element, "name") ?? "")
      : "";
    if (name !== "") names.add(name);
  }
  return [...names];
}

class HTMLAllCollection {
  constructor(token?: symbol) {
    if (token !== TOKEN)
      throw new TypeError(
        "Failed to construct 'HTMLAllCollection': Illegal constructor",
      );
  }

  get length(): number {
    return sourceOf(this).elements().length;
  }

  item(...args: Array<unknown>): SNElement | HTMLCollection | null {
    if (args.length === 0) return null;
    return allIndexedOrNamed(sourceOf(this), String(args[0]));
  }

  namedItem(...args: Array<unknown>): SNElement | HTMLCollection | null {
    if (args.length === 0)
      throw new TypeError(
        "Failed to execute 'namedItem' on 'HTMLAllCollection': 1 argument required, but only 0 present.",
      );
    return allNamed(sourceOf(this), String(args[0]));
  }

  *[Symbol.iterator](): IterableIterator<SNElement> {
    yield* sourceOf(this).elements();
  }

  get [Symbol.toStringTag](): string {
    return "HTMLAllCollection";
  }
}

Object.defineProperty(
  Reflect.get(HTMLAllCollection.prototype, "namedItem"),
  "length",
  { value: 1 },
);

function callTarget(): void {}

function allCollection(elements: () => Array<SNElement>): HTMLAllCollection {
  const source: AllSource = { elements, named: new Map() };
  const callable = callTarget.bind(null);
  Reflect.deleteProperty(callable, "length");
  Reflect.deleteProperty(callable, "name");
  Object.setPrototypeOf(callable, HTMLAllCollection.prototype);
  if (!(callable instanceof HTMLAllCollection))
    throw new TypeError("HTMLAllCollection could not be created");
  const target = callable;
  const isNamed = (key: string | symbol): key is string =>
    typeof key === "string" &&
    !Reflect.has(target, key) &&
    allNamed(source, key) != null;
  const proxy: HTMLAllCollection = new Proxy(target, {
    apply(_target, _this, args: Array<unknown>) {
      return proxy.item(...args);
    },
    get(target, key) {
      if (isIndex(key)) return elements()[Number(key)];
      if (typeof key === "symbol" || Reflect.has(target, key))
        return Reflect.get(target, key, proxy) as unknown;
      return allNamed(source, key) ?? undefined;
    },
    has(target, key) {
      if (isIndex(key)) return Number(key) < elements().length;
      return Reflect.has(target, key) || isNamed(key);
    },
    set(target, key, value) {
      if (isIndex(key)) throw unsupportedIndex("HTMLAllCollection", key);
      if (isNamed(key)) throw unsupportedName("HTMLAllCollection", key);
      return Reflect.set(target, key, value, proxy);
    },
    deleteProperty(target, key) {
      if (isIndex(key)) {
        if (Number(key) < elements().length)
          throw unsupportedIndex("HTMLAllCollection", key, true);
        return true;
      }
      if (isNamed(key)) throw unsupportedName("HTMLAllCollection", key, true);
      return Reflect.deleteProperty(target, key);
    },
    ownKeys(target) {
      return [
        ...elements().map((_, index) => String(index)),
        ...allSupportedNames(source).filter(
          (name) => !Reflect.has(target, name),
        ),
        ...Reflect.ownKeys(target),
      ];
    },
    getOwnPropertyDescriptor(target, key) {
      const own = Reflect.getOwnPropertyDescriptor(target, key);
      if (own != null) return own;
      if (isIndex(key)) {
        const element = elements()[Number(key)];
        return element == null
          ? undefined
          : {
              value: element,
              writable: false,
              enumerable: true,
              configurable: true,
            };
      }
      if (!isNamed(key)) return;
      return {
        value: allNamed(source, key),
        writable: false,
        enumerable: false,
        configurable: true,
      };
    },
  });
  sources.set(proxy, source);
  const native = Reflect.get(globalThis, "__nativium") as Host | undefined;
  native?.setIsHTMLDDA?.(proxy);
  return proxy;
}

export function installCollections(): Record<string, unknown> {
  Object.defineProperty(Option, "prototype", {
    value: interfaces.named("HTMLOptionElement").prototype,
    writable: false,
  });
  const filters: Record<string, (element: SNElement) => boolean> = {
    images: (element) => isHTML(element, "img"),
    forms: (element) => isHTML(element, "form"),
    links: (element) =>
      isHTML(element, "a", "area") && hasAttributeOn(element, "href"),
    anchors: (element) =>
      isHTML(element, "a") && hasAttributeOn(element, "name"),
    scripts: (element) => isHTML(element, "script"),
    embeds: (element) => isHTML(element, "embed"),
    applets: () => false,
  };
  const main = new Map<string, unknown>([
    ["all", allCollection(() => [html, ...tree(html)])],
  ]);
  for (const [name, isMember] of Object.entries(filters))
    main.set(name, liveCollection(html, isMember));
  main.set("plugins", main.get("embeds"));
  for (const [name, collection] of main)
    Object.defineProperty(SNDocument.prototype, name, {
      configurable: true,
      enumerable: true,
      get(this: SNDocument): unknown {
        if (this === document) return collection;
        const key = name === "plugins" ? "embeds" : name;
        const isMember = filters[key];
        return cachedList(this, `collection:${key}`, () =>
          isMember == null
            ? allCollection(() => [...documentTree(this)])
            : elementCollection(
                () =>
                  [...documentTree(this)].filter((element) =>
                    isMember(element),
                  ),
                true,
              ),
        );
      },
    });
  return {
    HTMLCollection,
    HTMLAllCollection,
    HTMLFormControlsCollection,
    HTMLOptionsCollection,
    NodeList,
    Option,
    RadioNodeList,
  };
}
