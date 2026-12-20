import type { SNNode } from "#renderer";
import {
  descendants,
  exotics,
  listedControls,
  readAttribute,
  slots,
  SNElement,
} from "#renderer";
import type { RadioNodeList } from "./lists.ts";
import { isIndex, radioNodeList } from "./lists.ts";

type Indexed = {
  name: string;
  length: (self: SNElement) => number;
  item: (self: SNElement, index: number) => unknown;
  setItem?: (self: SNElement, index: number, value: unknown) => void;
  named?: (self: SNElement, name: string) => unknown;
};

function slotDescriptor(
  value: unknown,
  isWritable: boolean,
  isEnumerable: boolean,
): PropertyDescriptor {
  return {
    value,
    writable: isWritable,
    enumerable: isEnumerable,
    configurable: true,
  };
}

function unsupported(
  kind: Indexed,
  key: string | symbol,
  action: string,
): TypeError {
  if (isIndex(key))
    return new TypeError(
      action === "delete"
        ? `Failed to delete an indexed property [${key}] from '${kind.name}': Index property deleter is not supported.`
        : `Failed to set an indexed property [${key}] on '${kind.name}': ${action}`,
    );
  return new TypeError(
    `Failed to set a named property '${String(key)}' on '${kind.name}': Named property setter is not supported.`,
  );
}

function isNamedKey(
  kind: Indexed,
  self: SNElement,
  key: string | symbol,
): key is string {
  return typeof key === "string" && kind.named?.(self, key) != null;
}

function exotic(kind: Indexed): (node: SNNode) => SNNode {
  return (node) => {
    const self: SNElement = new Proxy<SNElement>(node as SNElement, {
      get(target, key, receiver): unknown {
        if (isIndex(key)) return kind.item(self, Number(key));
        if (typeof key === "string") {
          const found = kind.named?.(self, key);
          if (found != null) return found;
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
      has(target, key): boolean {
        if (isIndex(key)) return Number(key) < kind.length(self);
        return isNamedKey(kind, self, key) || Reflect.has(target, key);
      },
      set(target, key, value, receiver): boolean {
        if (isIndex(key)) {
          if (kind.setItem == null)
            throw unsupported(
              kind,
              key,
              "Indexed property setter is not supported.",
            );
          kind.setItem(self, Number(key), value);
          return true;
        }
        if (isNamedKey(kind, self, key)) throw unsupported(kind, key, "");
        return Reflect.set(target, key, value, receiver);
      },
      deleteProperty(target, key): boolean {
        if (isIndex(key)) {
          if (Number(key) >= kind.length(self)) return true;
          throw unsupported(kind, key, "delete");
        }
        return Reflect.deleteProperty(target, key);
      },
      defineProperty(target, key, descriptor): boolean {
        if (isIndex(key)) {
          if (kind.setItem == null)
            throw unsupported(
              kind,
              key,
              "Index property setter is not supported.",
            );
          if (!("value" in descriptor))
            throw unsupported(
              kind,
              key,
              "Accessor properties are not allowed.",
            );
          kind.setItem(self, Number(key), descriptor.value);
          return true;
        }
        if (isNamedKey(kind, self, key)) throw unsupported(kind, key, "");
        return Reflect.defineProperty(target, key, descriptor);
      },
      ownKeys(target): Array<string | symbol> {
        const keys: Array<string | symbol> = [];
        const count = kind.length(self);
        for (let index = 0; index < count; index++) keys.push(String(index));
        return [...keys, ...Reflect.ownKeys(target)];
      },
      getOwnPropertyDescriptor(target, key): PropertyDescriptor | undefined {
        if (isIndex(key)) {
          const index = Number(key);
          return index < kind.length(self)
            ? slotDescriptor(kind.item(self, index), kind.setItem != null, true)
            : undefined;
        }
        if (typeof key === "string") {
          const found = kind.named?.(self, key);
          if (found != null) return slotDescriptor(found, false, false);
        }
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    return self;
  };
}

type Select = SNElement & {
  options: Record<number, unknown> & { length: number };
};

function setOption(select: SNElement, index: number, value: unknown): void {
  if (
    value != null &&
    !(value instanceof SNElement && value.localName === "option")
  )
    throw new TypeError(
      `Failed to set an indexed property [${index}] on 'HTMLSelectElement': parameter 2 is not of type 'HTMLOptionElement'.`,
    );
  Reflect.set((select as Select).options, index, value ?? null);
}

const pastNames = new WeakMap<SNElement, Map<string, WeakRef<SNElement>>>();
const radioLists = new WeakMap<SNElement, Map<string, RadioNodeList>>();

function nearestForm(element: SNElement): SNElement | null {
  let current = slots(element).parent;
  while (current instanceof SNElement) {
    if (slots(current).tag === "form") return current;
    current = slots(current).parent;
  }
  return null;
}

function formImages(form: SNElement): Array<SNElement> {
  return [...descendants(form)].filter(
    (element) => slots(element).tag === "img" && nearestForm(element) === form,
  );
}

function isNamed(element: SNElement, name: string): boolean {
  return (
    readAttribute(element, "id") === name ||
    readAttribute(element, "name") === name
  );
}

function namedElements(form: SNElement, name: string): Array<SNElement> {
  return [
    ...listedControls(form).filter((element) => isNamed(element, name)),
    ...formImages(form).filter((element) => isNamed(element, name)),
  ];
}

function pastElement(form: SNElement, name: string): SNElement | null {
  const past = pastNames.get(form)?.get(name)?.deref();
  if (past == null) return null;
  return listedControls(form).includes(past) || formImages(form).includes(past)
    ? past
    : null;
}

function namedProperty(
  form: SNElement,
  name: string,
): SNElement | RadioNodeList | null {
  if (name === "") return null;
  const found = namedElements(form, name);
  const [first] = found;
  if (first == null) return pastElement(form, name);
  const names = pastNames.get(form) ?? new Map<string, WeakRef<SNElement>>();
  pastNames.set(form, names);
  names.set(name, new WeakRef(first));
  if (found.length === 1) return first;
  const lists = radioLists.get(form) ?? new Map<string, RadioNodeList>();
  radioLists.set(form, lists);
  const list =
    lists.get(name) ?? radioNodeList(() => namedElements(form, name));
  lists.set(name, list);
  return list;
}

export function installLegacyObjects(): void {
  exotics.select = exotic({
    name: "HTMLSelectElement",
    length: (self) => (self as Select).options.length,
    item: (self, index) => (self as Select).options[index],
    setItem: setOption,
  });
  exotics.form = exotic({
    name: "HTMLFormElement",
    length: (self) => listedControls(self).length,
    item: (self, index) => listedControls(self)[index],
    named: namedProperty,
  });
}
