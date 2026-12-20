import type { SNElement, SNNode } from "#renderer";
import { readAttribute, setOptionAt, setOptionCount, slots } from "#renderer";
import { unsupportedIndex, unsupportedName } from "#web/idl";

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const TOKEN = Symbol("list");

export const tree = { version: 0 };

export function treeChanged(): void {
  tree.version += 1;
}

export const treeHooks: {
  attached: Array<(node: SNNode) => void>;
  detaching: Array<(node: SNNode) => void>;
  attribute:
    | ((owner: object, name: string, previous: string | undefined) => void)
    | null;
} = { attached: [], detaching: [], attribute: null };

type ListState = {
  source: (() => Array<unknown>) | null;
  version: number;
  items: Array<unknown>;
  owner: SNElement | null;
  isCached: boolean;
};

const states = new WeakMap<object, ListState>();

export function isIndex(key: string | symbol): key is string {
  return typeof key === "string" && /^(?:0|[1-9]\d*)$/.test(key);
}

function itemsOf<T>(list: object): Array<T> {
  const state = states.get(list);
  if (state == null) throw new TypeError("Illegal invocation");
  return refresh<T>(state);
}

function refresh<T>(state: ListState): Array<T> {
  if (
    state.source != null &&
    (!state.isCached || state.version !== tree.version)
  ) {
    state.items = state.source();
    state.version = tree.version;
  }
  return state.items as Array<T>;
}

function ownerOf(list: object): SNElement {
  const owner = states.get(list)?.owner;
  if (owner == null) throw new TypeError("Illegal invocation");
  return owner;
}

function namedIn(list: Array<SNElement>, name: string): SNElement | null {
  if (name === "") return null;
  for (const element of list) {
    if (
      readAttribute(element, "id") === name ||
      (slots(element).namespaceURI === HTML_NAMESPACE &&
        readAttribute(element, "name") === name)
    )
      return element;
  }
  return null;
}

function supportedNames(list: Array<SNElement>): Array<string> {
  const names = new Set<string>();
  for (const element of list) {
    const id = readAttribute(element, "id") ?? "";
    if (id !== "") names.add(id);
    const name =
      slots(element).namespaceURI === HTML_NAMESPACE
        ? (readAttribute(element, "name") ?? "")
        : "";
    if (name !== "") names.add(name);
  }
  return [...names];
}

function required(interfaceName: string, method: string, count: number): void {
  if (count === 0)
    throw new TypeError(
      `Failed to execute '${method}' on '${interfaceName}': 1 argument required, but only 0 present.`,
    );
}

type Kind = {
  name: string;
  isNamed: boolean;
  setIndex?: (list: object, index: number, value: unknown) => void;
};

function wrap<T extends object>(target: T, kind: Kind, state: ListState): T {
  const named = (key: string | symbol): SNElement | null =>
    typeof key === "string" && kind.isNamed && !Reflect.has(target, key)
      ? namedIn(refresh(state), key)
      : null;
  const proxy: T = new Proxy(target, {
    get(target, key, receiver) {
      if (isIndex(key)) return refresh(state)[Number(key)];
      if (typeof key === "symbol" || Reflect.has(target, key))
        return Reflect.get(target, key, receiver) as unknown;
      return named(key) ?? undefined;
    },
    has(target, key) {
      if (isIndex(key)) return Number(key) < refresh(state).length;
      return Reflect.has(target, key) || named(key) != null;
    },
    set(target, key, value, receiver) {
      if (isIndex(key)) {
        if (kind.setIndex == null) throw unsupportedIndex(kind.name, key);
        kind.setIndex(receiver as object, Number(key), value);
        return true;
      }
      if (typeof key === "string" && named(key) != null)
        throw unsupportedName(kind.name, key);
      return Reflect.set(target, key, value, receiver);
    },
    deleteProperty(target, key) {
      if (isIndex(key)) {
        if (Number(key) < refresh(state).length)
          throw unsupportedIndex(kind.name, key, true);
        return true;
      }
      if (typeof key === "string" && named(key) != null)
        throw unsupportedName(kind.name, key, true);
      return Reflect.deleteProperty(target, key);
    },
    defineProperty(target, key, descriptor) {
      if (isIndex(key)) return false;
      return Reflect.defineProperty(target, key, descriptor);
    },
    ownKeys(target) {
      const items = refresh(state);
      const names = kind.isNamed
        ? supportedNames(items as Array<SNElement>).filter(
            (name) => !Reflect.has(target, name),
          )
        : [];
      return [
        ...items.map((_, index) => String(index)),
        ...names,
        ...Reflect.ownKeys(target),
      ];
    },
    getOwnPropertyDescriptor(target, key) {
      const own = Reflect.getOwnPropertyDescriptor(target, key);
      if (own != null) return own;
      if (isIndex(key)) {
        const item = refresh(state)[Number(key)];
        return item === undefined
          ? undefined
          : {
              value: item,
              writable: kind.setIndex != null,
              enumerable: true,
              configurable: true,
            };
      }
      const element = named(key);
      return element == null
        ? undefined
        : {
            value: element,
            writable: false,
            enumerable: false,
            configurable: true,
          };
    },
  });
  states.set(proxy, state);
  return proxy;
}

function stateFor(
  source: (() => Array<unknown>) | Array<unknown>,
  owner: SNElement | null = null,
  isCached = false,
): ListState {
  return typeof source === "function"
    ? { source, version: -1, items: [], owner, isCached }
    : { source: null, version: 0, items: source, owner, isCached: true };
}

export class NodeList {
  [index: number]: SNNode | undefined;
  declare [Symbol.iterator]: () => ArrayIterator<SNNode>;
  declare forEach: (
    callback: (value: SNNode, key: number, parent: NodeList) => void,
    thisArg?: unknown,
  ) => void;

  declare entries: () => ArrayIterator<[number, SNNode]>;
  declare keys: () => ArrayIterator<number>;
  declare values: () => ArrayIterator<SNNode>;

  constructor(token?: symbol, state?: ListState) {
    if (token !== TOKEN || state == null)
      throw new TypeError(
        `Failed to construct '${new.target.name}': Illegal constructor`,
      );
    return wrap(this, { name: "NodeList", isNamed: false }, state);
  }

  get length(): number {
    return itemsOf(this).length;
  }

  item(...args: Array<unknown>): SNNode | null {
    required("NodeList", "item", args.length);
    return itemsOf<SNNode>(this)[Number(args[0]) >>> 0] ?? null;
  }
}

function isRadio(element: SNElement): boolean {
  return (
    slots(element).tag === "input" && readAttribute(element, "type") === "radio"
  );
}

export class RadioNodeList extends NodeList {
  get value(): string {
    for (const input of itemsOf<SNElement>(this))
      if (isRadio(input) && input.checked) return input.value;
    return "";
  }

  set value(value: string) {
    for (const input of itemsOf<SNElement>(this))
      if (isRadio(input) && input.value === value) {
        input.checked = true;
        return;
      }
  }
}

export class HTMLCollection {
  [index: number]: SNElement | undefined;
  declare [Symbol.iterator]: () => ArrayIterator<SNElement>;

  constructor(token?: symbol, state?: ListState) {
    if (token !== TOKEN || state == null)
      throw new TypeError(
        `Failed to construct '${new.target.name}': Illegal constructor`,
      );
    return wrap(this, kindOf(new.target), state);
  }

  get length(): number {
    return itemsOf(this).length;
  }

  item(...args: Array<unknown>): SNElement | null {
    required("HTMLCollection", "item", args.length);
    return itemsOf<SNElement>(this)[Number(args[0]) >>> 0] ?? null;
  }

  namedItem(...args: Array<unknown>): SNElement | RadioNodeList | null {
    required("HTMLCollection", "namedItem", args.length);
    return namedIn(itemsOf(this), String(args[0]));
  }
}

export class HTMLFormControlsCollection extends HTMLCollection {
  override namedItem(
    ...args: Array<unknown>
  ): SNElement | RadioNodeList | null {
    required("HTMLFormControlsCollection", "namedItem", args.length);
    const name = String(args[0]);
    if (name === "") return null;
    const isMatch = (element: SNElement): boolean =>
      readAttribute(element, "id") === name ||
      readAttribute(element, "name") === name;
    const found = itemsOf<SNElement>(this).filter((element) =>
      isMatch(element),
    );
    if (found.length < 2) return found[0] ?? null;
    return new RadioNodeList(
      TOKEN,
      stateFor(() =>
        itemsOf<SNElement>(this).filter((element) => isMatch(element)),
      ),
    );
  }
}

type Select = SNElement & {
  selectedIndex: number;
  add: (element: unknown, before?: unknown) => void;
  remove: (index?: number) => void;
};

function setOption(list: object, index: number, value: unknown): void {
  setOptionAt(ownerOf(list), index, value);
}

export class HTMLOptionsCollection extends HTMLCollection {
  override get length(): number {
    return itemsOf(this).length;
  }

  override set length(value: number) {
    setOptionCount(ownerOf(this), value);
  }

  get selectedIndex(): number {
    return (ownerOf(this) as Select).selectedIndex;
  }

  set selectedIndex(value: number) {
    (ownerOf(this) as Select).selectedIndex = value;
  }

  add(...args: Array<unknown>): void {
    required("HTMLOptionsCollection", "add", args.length);
    (ownerOf(this) as Select).add(args[0], args[1]);
  }

  remove(...args: Array<unknown>): void {
    required("HTMLOptionsCollection", "remove", args.length);
    (ownerOf(this) as Select).remove(Number(args[0]));
  }
}

function kindOf(constructor: unknown): Kind {
  if (constructor === HTMLOptionsCollection)
    return {
      name: "HTMLOptionsCollection",
      isNamed: true,
      setIndex: setOption,
    };
  if (constructor === HTMLFormControlsCollection)
    return { name: "HTMLFormControlsCollection", isNamed: true };
  return { name: "HTMLCollection", isNamed: true };
}

for (const prototype of [NodeList.prototype, HTMLCollection.prototype])
  Object.defineProperty(prototype, Symbol.iterator, {
    configurable: true,
    writable: true,
    value: Array.prototype.values,
  });

for (const name of ["entries", "forEach", "keys", "values"] as const)
  Object.defineProperty(NodeList.prototype, name, {
    configurable: true,
    enumerable: true,
    writable: true,
    value: Reflect.get(Array.prototype, name) as unknown,
  });

for (const [prototype, tag] of [
  [NodeList.prototype, "NodeList"],
  [RadioNodeList.prototype, "RadioNodeList"],
  [HTMLCollection.prototype, "HTMLCollection"],
  [HTMLFormControlsCollection.prototype, "HTMLFormControlsCollection"],
  [HTMLOptionsCollection.prototype, "HTMLOptionsCollection"],
] as const)
  Object.defineProperty(prototype, Symbol.toStringTag, {
    configurable: true,
    value: tag,
  });

export function nodeList(
  source: (() => Array<SNNode>) | Array<SNNode>,
  isCached = false,
): NodeList {
  return new NodeList(TOKEN, stateFor(source, null, isCached));
}

export function elementCollection(
  source: (() => Array<SNElement>) | Array<SNElement>,
  isCached = false,
): HTMLCollection {
  return new HTMLCollection(TOKEN, stateFor(source, null, isCached));
}

export function controlsCollection(
  source: () => Array<SNElement>,
): HTMLFormControlsCollection {
  return new HTMLFormControlsCollection(TOKEN, stateFor(source));
}

export function radioNodeList(source: () => Array<SNElement>): RadioNodeList {
  return new RadioNodeList(TOKEN, stateFor(source));
}

export function optionsCollection(
  select: SNElement,
  source: () => Array<SNElement>,
): HTMLOptionsCollection {
  return new HTMLOptionsCollection(TOKEN, stateFor(source, select));
}
