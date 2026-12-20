import type { SNElement } from "#renderer";
import { readAttribute } from "#renderer";
import { DOMException, invokeOn } from "#web/events";

function context(method: string): string {
  return `Failed to execute '${method}' on 'DOMTokenList': `;
}

function invalid(token: string, method: string): void {
  if (token === "")
    throw new DOMException(
      `${context(method)}The token provided must not be empty.`,
      "SyntaxError",
    );
  if (/\s/.test(token))
    throw new DOMException(
      `${context(method)}The token provided ('${token}') contains HTML space characters, which are not valid in tokens.`,
      "InvalidCharacterError",
    );
}

export const LINK_RELATIONS: ReadonlySet<string> = new Set([
  "alternate",
  "apple-touch-icon",
  "apple-touch-icon-precomposed",
  "canonical",
  "compression-dictionary",
  "dns-prefetch",
  "icon",
  "manifest",
  "modulepreload",
  "next",
  "preconnect",
  "prefetch",
  "preload",
  "prerender",
  "stylesheet",
]);

export const HYPERLINK_RELATIONS: ReadonlySet<string> = new Set([
  "noopener",
  "noreferrer",
  "opener",
]);

export const SANDBOX_FLAGS: ReadonlySet<string> = new Set([
  "allow-downloads",
  "allow-forms",
  "allow-modals",
  "allow-orientation-lock",
  "allow-pointer-lock",
  "allow-popups",
  "allow-popups-to-escape-sandbox",
  "allow-presentation",
  "allow-same-origin",
  "allow-scripts",
  "allow-storage-access-by-user-activation",
  "allow-top-navigation",
  "allow-top-navigation-by-user-activation",
]);

type ListState = {
  owner: SNElement;
  attribute: string;
  supported: ReadonlySet<string> | null;
  indexed: number;
};

const states = new WeakMap<DOMTokenList, ListState>();

function stateOf(list: DOMTokenList): ListState {
  const state = states.get(list);
  if (state == null) throw new TypeError("Illegal invocation");
  return state;
}

function tokensOf(list: DOMTokenList): Array<string> {
  const { owner, attribute } = stateOf(list);
  const value = readAttribute(owner, attribute) ?? "";
  return [
    ...new Set(value.split(/[\t\n\f\r ]+/).filter((token) => token !== "")),
  ];
}

function write(list: DOMTokenList, tokens: Array<string>): void {
  const { owner, attribute } = stateOf(list);
  invokeOn(owner, "setAttribute", attribute, tokens.join(" "));
}

export function syncIndices(list: DOMTokenList): void {
  const state = stateOf(list);
  const tokens = tokensOf(list);
  for (let index = state.indexed; index < tokens.length; index++)
    Object.defineProperty(list, index, {
      configurable: true,
      enumerable: true,
      get: () => tokensOf(list)[index],
    });
  for (let index = tokens.length; index < state.indexed; index++)
    Reflect.deleteProperty(list, index);
  state.indexed = tokens.length;
}

export class DOMTokenList {
  [index: number]: string | undefined;

  constructor(
    owner: SNElement,
    attribute: string,
    supported: ReadonlySet<string> | null = null,
  ) {
    states.set(this, { owner, attribute, supported, indexed: 0 });
    syncIndices(this);
  }

  get length(): number {
    return tokensOf(this).length;
  }

  get value(): string {
    const { owner, attribute } = stateOf(this);
    return readAttribute(owner, attribute) ?? "";
  }

  set value(value: unknown) {
    const { owner, attribute } = stateOf(this);
    invokeOn(owner, "setAttribute", attribute, String(value));
  }

  item(index: number): string | null {
    return tokensOf(this)[index] ?? null;
  }

  contains(token: unknown): boolean {
    return tokensOf(this).includes(String(token));
  }

  add(...args: Array<unknown>): void {
    const tokens = args.map(String);
    for (const token of tokens) invalid(token, "add");
    const list = tokensOf(this);
    for (const token of tokens) if (!list.includes(token)) list.push(token);
    write(this, list);
  }

  remove(...args: Array<unknown>): void {
    const tokens = args.map(String);
    for (const token of tokens) invalid(token, "remove");
    const { owner, attribute } = stateOf(this);
    if (readAttribute(owner, attribute) == null) return;
    write(
      this,
      tokensOf(this).filter((token) => !tokens.includes(token)),
    );
  }

  toggle(given: unknown, isForced?: boolean): boolean {
    const token = String(given);
    invalid(token, "toggle");
    const isHas = this.contains(token);
    if (isHas && isForced !== true) {
      this.remove(token);
      return false;
    }
    if (!isHas && isForced !== false) {
      this.add(token);
      return true;
    }
    return isHas;
  }

  replace(from: unknown, to: unknown): boolean {
    const token = String(from);
    const next = String(to);
    invalid(token, "replace");
    invalid(next, "replace");
    const list = tokensOf(this);
    const index = list.indexOf(token);
    if (index === -1) return false;
    const replaced = list
      .map((item) => (item === token ? next : item))
      .filter((item, position, all) => all.indexOf(item) === position);
    write(this, replaced);
    return true;
  }

  supports(token: string): boolean {
    const { supported } = stateOf(this);
    if (supported == null)
      throw new TypeError(
        `${context("supports")}DOMTokenList has no supported tokens.`,
      );
    return supported.has(token.toLowerCase());
  }

  forEach(
    callback: (value: string, index: number, list: DOMTokenList) => void,
  ): void {
    for (const [index, token] of tokensOf(this).entries())
      callback(token, index, this);
  }

  entries(): IterableIterator<[number, string]> {
    return tokensOf(this).entries();
  }

  keys(): IterableIterator<number> {
    return tokensOf(this).keys();
  }

  values(): IterableIterator<string> {
    return tokensOf(this).values();
  }

  toString(): string {
    return this.value;
  }

  [Symbol.iterator](): IterableIterator<string> {
    return this.values();
  }
}

Object.defineProperty(DOMTokenList.prototype, Symbol.toStringTag, {
  configurable: true,
  value: "DOMTokenList",
});
