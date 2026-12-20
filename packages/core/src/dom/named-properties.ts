import type { SNDocument, SNElement, SNNode } from "#renderer";
import {
  descendants,
  documentNodes,
  SNElement as Element,
  readAttribute,
  rootOf,
  slots,
} from "#renderer";
import { unsupportedName } from "#web/idl";
import { elementCollection, tree, treeHooks } from "./lists.ts";

const NAMED_TAGS = new Set(["embed", "form", "iframe", "img", "object"]);

type Named = { elements: Array<SNElement>; frame: SNElement | null };

type Scope = {
  version: number;
  names: Map<string, Named>;
  candidates: Set<string>;
  attached: Array<WeakRef<SNElement>>;
  isStale: boolean;
};

const scopes = new WeakMap<SNDocument, Scope>();
const scoping = { isActive: false };
const PENDING_LIMIT = 256;

function namesOf(element: SNElement): Array<string> {
  const { attributes } = slots(element);
  const id = attributes.get("id") ?? "";
  const name = NAMED_TAGS.has(slots(element).tag)
    ? (attributes.get("name") ?? "")
    : "";
  return [id, name].filter((value) => value !== "");
}

function* subtree(element: SNElement): Generator<SNElement> {
  yield element;
  yield* descendants(element);
}

function namedIndex(owner: SNDocument, scope: Scope): Map<string, Named> {
  if (scope.version === tree.version) return scope.names;
  const names = new Map<string, Named>();
  for (const node of documentNodes(owner)) {
    if (!(node instanceof Element)) continue;
    for (const element of subtree(node)) {
      const unique = new Set(namesOf(element));
      for (const name of unique) {
        const named = names.get(name) ?? { elements: [], frame: null };
        names.set(name, named);
        named.elements.push(element);
        if (
          slots(element).tag === "iframe" &&
          readAttribute(element, "name") === name
        )
          named.frame ??= element;
      }
    }
  }
  scope.version = tree.version;
  scope.names = names;
  return names;
}

function scopeOf(owner: SNDocument): Scope {
  const found = scopes.get(owner);
  if (found != null) return found;
  const scope: Scope = {
    version: -1,
    names: new Map(),
    candidates: new Set(),
    attached: [],
    isStale: true,
  };
  scopes.set(owner, scope);
  scoping.isActive = true;
  return scope;
}

function refresh(owner: SNDocument, scope: Scope): void {
  if (scope.isStale) {
    scope.isStale = false;
    scope.attached = [];
    scope.candidates = new Set(namedIndex(owner, scope).keys());
    return;
  }
  if (scope.attached.length === 0) return;
  const attached = scope.attached;
  scope.attached = [];
  for (const reference of attached) {
    const node = reference.deref();
    if (node == null) continue;
    for (const element of subtree(node))
      for (const name of namesOf(element)) scope.candidates.add(name);
  }
}

function namedValue(owner: SNDocument, name: string): unknown {
  const scope = scopeOf(owner);
  const named = namedIndex(owner, scope).get(name);
  if (named == null) return undefined;
  if (named.frame != null) return Reflect.get(named.frame, "contentWindow");
  if (named.elements.length === 1) return named.elements[0];
  return elementCollection(
    () => namedIndex(owner, scope).get(name)?.elements ?? [],
  );
}

function isVisible(
  owner: SNDocument,
  target: object,
  key: string | symbol,
): key is string {
  if (typeof key !== "string") return false;
  const scope = scopeOf(owner);
  refresh(owner, scope);
  if (!scope.candidates.has(key)) return false;
  const parent = Reflect.getPrototypeOf(target);
  if (parent != null && Reflect.has(parent, key)) return false;
  if (namedIndex(owner, scope).has(key)) return true;
  scope.candidates.delete(key);
  return false;
}

export function windowProperties(
  parent: object,
  documentOf: () => SNDocument,
): object {
  const target: object = Object.create(parent) as object;
  Object.defineProperty(target, Symbol.toStringTag, {
    value: "WindowProperties",
    configurable: true,
  });
  const properties: object = new Proxy(target, {
    getOwnPropertyDescriptor: (base, key) =>
      isVisible(documentOf(), base, key)
        ? {
            value: namedValue(documentOf(), key),
            writable: true,
            enumerable: false,
            configurable: true,
          }
        : Reflect.getOwnPropertyDescriptor(base, key),
    has: (base, key) =>
      isVisible(documentOf(), base, key) || Reflect.has(base, key),
    get: (base, key, receiver) =>
      isVisible(documentOf(), base, key)
        ? namedValue(documentOf(), key)
        : (Reflect.get(base, key, receiver) as unknown),
    set: (base, key, value, receiver) => {
      if (receiver === properties && typeof key === "string")
        throw unsupportedName("WindowProperties", key);
      return Reflect.set(base, key, value, receiver);
    },
    defineProperty: (base, key, descriptor) => {
      if (typeof key === "string")
        throw unsupportedName("WindowProperties", key);
      return Reflect.defineProperty(base, key, descriptor);
    },
    deleteProperty: (base, key) =>
      !isVisible(documentOf(), base, key) && Reflect.deleteProperty(base, key),
    setPrototypeOf: (base, prototype) =>
      prototype === Reflect.getPrototypeOf(base),
    preventExtensions: () => false,
  });
  return properties;
}

function scopeAt(node: SNNode): Scope | undefined {
  return scopes.get(rootOf(node) as SNDocument);
}

function attached(node: SNNode): void {
  if (!scoping.isActive || !(node instanceof Element)) return;
  const scope = scopeAt(node);
  if (scope == null || scope.isStale) return;
  if (scope.attached.length < PENDING_LIMIT)
    scope.attached.push(new WeakRef(node));
  else scope.isStale = true;
}

export function installNamedProperties(): void {
  if (treeHooks.attribute != null) return;
  treeHooks.attached.push(attached);
  treeHooks.attribute = (owner, name) => {
    if (!scoping.isActive || !(owner instanceof Element)) return;
    const scope = scopeAt(owner);
    if (scope == null) return;
    if (name === "name" && !NAMED_TAGS.has(slots(owner).tag)) return;
    for (const next of namesOf(owner)) scope.candidates.add(next);
  };
}
