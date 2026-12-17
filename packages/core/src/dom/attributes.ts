import { DOMException } from "#web/events";
import { idl } from "#web/idl";
import { treeChanged, treeHooks } from "./lists.ts";

type Owner = {
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
};

type Binding = { owner: Owner; map: AttributeMap } | { value: string };

type Qualified = { namespace: string | null; prefix: string | null };

const bindings = new WeakMap<Attr, Binding>();
const names = new WeakMap<Attr, string>();
const detached = new WeakMap<Attr, Qualified>();
const TOKEN = Symbol("Attr");

export const attributeHooks = {
  created: (_attribute: Attr): void => {},
  write: (_owner: Owner, _name: string, _value: string | null): void => {},
};

function bindingOf(attribute: Attr): Binding {
  return bindings.get(attribute) ?? { value: "" };
}

function detach(attribute: Attr, value: string, map: AttributeMap): Attr {
  detached.set(attribute, {
    namespace: map.namespaces.get(nameOf(attribute)) ?? null,
    prefix: prefixOf(nameOf(attribute), map.namespaces.has(nameOf(attribute))),
  });
  bindings.set(attribute, { value });
  return attribute;
}

function nameOf(attribute: Attr): string {
  const name = names.get(attribute);
  if (name == null) throw new TypeError("Illegal invocation");
  return name;
}

function prefixOf(name: string, isNamespaced: boolean): string | null {
  const colon = name.indexOf(":");
  return isNamespaced && colon > 0 ? name.slice(0, colon) : null;
}

function qualifiedOf(attribute: Attr): Qualified {
  const binding = bindingOf(attribute);
  if (!("map" in binding))
    return detached.get(attribute) ?? { namespace: null, prefix: null };
  const name = nameOf(attribute);
  const namespace = binding.map.namespaces.get(name) ?? null;
  return { namespace, prefix: prefixOf(name, namespace != null) };
}

export function createAttr(
  name: string,
  namespace: string | null,
  prefix: string | null,
  value = "",
): Attr {
  const attribute = new Attr(TOKEN, name, { value });
  detached.set(attribute, { namespace, prefix });
  return attribute;
}

export function attrNamespace(attribute: Attr): Qualified {
  return qualifiedOf(attribute);
}

export class Attr {
  constructor(token?: symbol, name?: string, binding?: Binding) {
    if (token !== TOKEN || name == null || binding == null)
      throw new TypeError("Illegal constructor");
    names.set(this, name);
    bindings.set(this, binding);
    attributeHooks.created(this);
  }

  get name(): string {
    return nameOf(this);
  }

  get localName(): string {
    const name = nameOf(this);
    const { prefix } = qualifiedOf(this);
    return prefix == null ? name : name.slice(prefix.length + 1);
  }

  get namespaceURI(): string | null {
    return qualifiedOf(this).namespace;
  }

  get prefix(): string | null {
    return qualifiedOf(this).prefix;
  }

  get specified(): boolean {
    return true;
  }

  get value(): string {
    const binding = bindingOf(this);
    return "map" in binding
      ? (binding.map.get(nameOf(this)) ?? "")
      : binding.value;
  }

  set value(given: unknown) {
    const next = String(given);
    const binding = bindingOf(this);
    if ("owner" in binding)
      attributeHooks.write(binding.owner, nameOf(this), next);
    else bindings.set(this, { value: next });
  }

  get ownerElement(): Owner | null {
    const binding = bindingOf(this);
    return "owner" in binding ? binding.owner : null;
  }
}

const stores = new WeakMap<NamedNodeMap, AttributeMap>();

const NONE: ReadonlyMap<string, never> = new Map<string, never>();

export class AttributeMap {
  private attrs: Map<string, Attr> | null = null;
  private spaces: Map<string, string> | null = null;
  readonly names = new Map<string, string>();
  readonly owner: Owner;
  facade: NamedNodeMap | null = null;
  watchers: Map<string, () => void> | null = null;

  constructor(owner: Owner) {
    this.owner = owner;
  }

  get nodes(): ReadonlyMap<string, Attr> {
    return this.attrs ?? NONE;
  }

  get namespaces(): ReadonlyMap<string, string> {
    return this.spaces ?? NONE;
  }

  setNamespace(name: string, namespace: string): void {
    (this.spaces ??= new Map()).set(name, namespace);
  }

  node(name: string): Attr {
    const found = this.nodes.get(name);
    if (found != null) return found;
    const created = new Attr(TOKEN, name, { owner: this.owner, map: this });
    (this.attrs ??= new Map()).set(name, created);
    return created;
  }

  get size(): number {
    return this.names.size;
  }

  get(name: string): string | undefined {
    return this.names.get(name);
  }

  has(name: string): boolean {
    return this.names.has(name);
  }

  find(namespace: string | null, localName: string): string | null {
    for (const name of this.names.keys()) {
      const found = this.namespaces.get(name) ?? null;
      if (found !== namespace) continue;
      const prefix = prefixOf(name, found != null);
      if ((prefix == null ? name : name.slice(prefix.length + 1)) === localName)
        return name;
    }
    return null;
  }

  set(name: string, value: string): this {
    const previous = this.names.get(name);
    this.names.set(name, value);
    treeChanged();
    if (name === "id" || name === "name")
      treeHooks.attribute?.(this.owner, name, previous);
    const isNew = previous == null;
    if (isNew && this.facade != null) index(this.facade, this);
    this.watchers?.get(name)?.();
    return this;
  }

  delete(name: string): boolean {
    const value = this.names.get(name);
    if (value == null) return false;
    const before = this.facade == null ? null : [...this.names.keys()];
    const node = this.nodes.get(name);
    if (node != null) detach(node, value, this);
    this.names.delete(name);
    this.spaces?.delete(name);
    treeChanged();
    if (name === "id" || name === "name")
      treeHooks.attribute?.(this.owner, name, value);
    this.attrs?.delete(name);
    if (this.facade != null) index(this.facade, this, before);
    this.watchers?.get(name)?.();
    return true;
  }

  clear(): void {
    const before = this.facade == null ? null : [...this.names.keys()];
    for (const [name, node] of this.nodes)
      detach(node, this.names.get(name) ?? "", this);
    const named = ["id", "name"].map(
      (name) => [name, this.names.get(name)] as const,
    );
    this.names.clear();
    this.attrs = null;
    this.spaces = null;
    treeChanged();
    for (const [name, previous] of named)
      if (previous != null) treeHooks.attribute?.(this.owner, name, previous);
    if (this.facade != null) index(this.facade, this, before);
    const watchers = this.watchers?.values() ?? [];
    for (const watcher of watchers) watcher();
  }

  watch(name: string, watcher: () => void): void {
    this.watchers ??= new Map();
    this.watchers.set(name, watcher);
  }

  keys(): MapIterator<string> {
    return this.names.keys();
  }

  values(): MapIterator<string> {
    return this.names.values();
  }

  entries(): MapIterator<[string, string]> {
    return this.names.entries();
  }

  adopt(attribute: Attr): Attr | null {
    const { namespace } = qualifiedOf(attribute);
    const name = nameOf(attribute);
    const existing =
      namespace == null && !this.names.has(name)
        ? null
        : (this.find(namespace, attribute.localName) ??
          (namespace == null && this.names.has(name) ? name : null));
    const previous = existing == null ? null : this.node(existing);
    if (previous === attribute) return attribute;
    const value = attribute.value;
    if (existing != null && existing !== name) this.delete(existing);
    const before = previous == null ? "" : previous.value;
    this.attrs?.delete(name);
    if (namespace != null) this.setNamespace(name, namespace);
    attributeHooks.write(this.owner, name, value);
    (this.attrs ??= new Map()).set(name, attribute);
    detached.delete(attribute);
    bindings.set(attribute, { owner: this.owner, map: this });
    if (previous == null) return null;
    bindings.set(previous, { value: before });
    detached.set(previous, {
      namespace,
      prefix: prefixOf(existing ?? name, namespace != null),
    });
    return previous;
  }

  get facadeMap(): NamedNodeMap {
    if (this.facade == null) {
      const facade: NamedNodeMap = Reflect.construct(
        Object,
        [],
        NamedNodeMap,
      ) as NamedNodeMap;
      stores.set(facade, this);
      this.facade = facade;
      index(facade, this);
    }
    return this.facade;
  }
}

function storeOf(map: NamedNodeMap): AttributeMap {
  const store = stores.get(map);
  if (store == null) throw new TypeError("Illegal constructor");
  return store;
}

function isNamedVisible(name: string): boolean {
  return !/^\d+$/.test(name) && !Reflect.has(NamedNodeMap.prototype, name);
}

function index(
  facade: NamedNodeMap,
  store: AttributeMap,
  before: Array<string> | null = null,
): void {
  const removed = before ?? [];
  for (const name of removed)
    if (!store.names.has(name) && isNamedVisible(name))
      Reflect.deleteProperty(facade, name);
  const current = [...store.names.keys()];
  for (const [position, name] of current.entries()) {
    Object.defineProperty(facade, position, {
      configurable: true,
      enumerable: true,
      get: () => store.node(name),
    });
    if (isNamedVisible(name))
      Object.defineProperty(facade, name, {
        configurable: true,
        enumerable: false,
        get: () => store.node(name),
      });
  }
  for (
    let position = current.length;
    position < (before?.length ?? 0);
    position++
  )
    Reflect.deleteProperty(facade, position);
}

function notFound(method: string, name: string): DOMException {
  return new DOMException(
    `Failed to execute '${method}' on 'NamedNodeMap': No item with name '${name}' was found.`,
    "NotFoundError",
  );
}

export class NamedNodeMap {
  [index: number]: Attr;

  constructor() {
    throw new TypeError("Illegal constructor");
  }

  get length(): number {
    return storeOf(this).names.size;
  }

  item(index: number): Attr | null {
    const store = storeOf(this);
    const name = [...store.names.keys()][index];
    return name == null ? null : store.node(name);
  }

  getNamedItem(name: string): Attr | null {
    const store = storeOf(this);
    const key = name.toLowerCase();
    return store.names.has(key) ? store.node(key) : null;
  }

  getNamedItemNS(namespace: string | null, name: string): Attr | null {
    const store = storeOf(this);
    const found = store.find(
      namespace === "" ? null : (namespace ?? null),
      name,
    );
    return found == null ? null : store.node(found);
  }

  setNamedItem(attribute: Attr): Attr | null {
    return storeOf(this).adopt(attribute);
  }

  setNamedItemNS(attribute: Attr): Attr | null {
    return storeOf(this).adopt(attribute);
  }

  removeNamedItem(name: string): Attr {
    const found = this.getNamedItem(name);
    if (found == null) throw notFound("removeNamedItem", name);
    attributeHooks.write(storeOf(this).owner, found.name, null);
    return found;
  }

  removeNamedItemNS(namespace: string | null, name: string): Attr {
    const found = this.getNamedItemNS(namespace, name);
    if (found == null) throw notFound("removeNamedItemNS", name);
    attributeHooks.write(storeOf(this).owner, found.name, null);
    return found;
  }

  *[Symbol.iterator](): Generator<Attr> {
    const store = storeOf(this);
    for (const name of store.names.keys()) yield store.node(name);
  }
}

idl(NamedNodeMap);
