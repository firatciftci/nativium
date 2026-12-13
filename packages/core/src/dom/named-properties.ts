import type { SNDocument, SNElement, SNNode } from "#renderer";
import {
  descendants,
  documentNodes,
  SNElement as Element,
  onFlush,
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
  suspects: Set<string>;
};

const scopes = new WeakMap<SNDocument, Scope>();
const live = new Set<WeakRef<SNDocument>>();

function namesOf(element: SNElement): Array<string> {
  const { attributes } = slots(element);
  const id = attributes.get("id") ?? "";
  const name = NAMED_TAGS.has(element.localName)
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
          element.localName === "iframe" &&
          element.getAttribute("name") === name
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
    suspects: new Set(),
  };
  scopes.set(owner, scope);
  live.add(new WeakRef(owner));
  for (const name of namedIndex(owner, scope).keys())
    scope.candidates.add(name);
  return scope;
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
  if (!scope.candidates.has(key)) return false;
  const parent = Reflect.getPrototypeOf(target);
  return (
    (parent == null || !Reflect.has(parent, key)) &&
    namedIndex(owner, scope).has(key)
  );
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
  const root = node.getRootNode();
  return scopes.get(root as SNDocument);
}

function attached(node: SNNode): void {
  if (!(node instanceof Element)) return;
  const scope = scopeAt(node);
  if (scope == null) return;
  for (const element of subtree(node))
    for (const name of namesOf(element)) scope.candidates.add(name);
}

function detaching(node: SNNode): void {
  if (!(node instanceof Element)) return;
  const scope = scopeAt(node);
  if (scope == null || scope.candidates.size === 0) return;
  for (const element of subtree(node))
    for (const name of namesOf(element)) scope.suspects.add(name);
}

function prune(): void {
  for (const reference of live) {
    const owner = reference.deref();
    const scope = owner == null ? undefined : scopes.get(owner);
    if (owner == null || scope == null) {
      live.delete(reference);
      continue;
    }
    if (scope.suspects.size === 0) continue;
    const names = namedIndex(owner, scope);
    for (const name of scope.suspects)
      if (!names.has(name)) scope.candidates.delete(name);
    scope.suspects.clear();
  }
}

export function installNamedProperties(): void {
  if (treeHooks.attribute != null) return;
  treeHooks.attached.push(attached);
  treeHooks.detaching.push(detaching);
  treeHooks.attribute = (owner, name, previous) => {
    if (!(owner instanceof Element)) return;
    const scope = scopeAt(owner);
    if (scope == null) return;
    if (previous != null && previous !== "") scope.suspects.add(previous);
    if (name === "name" && !NAMED_TAGS.has(owner.localName)) return;
    for (const next of namesOf(owner)) scope.candidates.add(next);
  };
  onFlush(prune);
}
