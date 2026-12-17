import { idl, slotted } from "./idl.ts";

const LIST = Symbol("DOMStringList");
const lists = slotted<Array<string>>();

function isIndex(key: string | symbol): boolean {
  return typeof key === "string" && String(Number(key) >>> 0) === key;
}

function required(method: string, args: Array<unknown>): void {
  if (args.length === 0)
    throw new TypeError(
      `Failed to execute '${method}' on 'DOMStringList': 1 argument required, but only 0 present.`,
    );
}

export class DOMStringList {
  readonly [index: number]: string;

  constructor(token?: symbol, values: Array<string> = []) {
    if (token !== LIST)
      throw new TypeError(
        "Failed to construct 'DOMStringList': Illegal constructor",
      );
    for (const [index, value] of values.entries())
      Object.defineProperty(this, index, {
        value,
        enumerable: true,
        configurable: true,
      });
    const list = new Proxy(this, {
      defineProperty: (target, key, descriptor) =>
        !isIndex(key) && Reflect.defineProperty(target, key, descriptor),
      deleteProperty: (target, key) =>
        !(isIndex(key) && Object.hasOwn(target, key)) &&
        Reflect.deleteProperty(target, key),
    });
    lists.slots.set(list, [...values]);
    return list;
  }

  get length(): number {
    return lists.slot(this).length;
  }

  contains(...args: Array<unknown>): boolean {
    required("contains", args);
    return lists.slot(this).includes(String(args[0]));
  }

  item(...args: Array<unknown>): string | null {
    required("item", args);
    return lists.slot(this)[Number(args[0]) >>> 0] ?? null;
  }
}

Object.defineProperty(DOMStringList.prototype, Symbol.iterator, {
  value: Array.prototype[Symbol.iterator],
  writable: true,
  configurable: true,
});
const { constructor } = DOMStringList.prototype;
Reflect.deleteProperty(DOMStringList.prototype, "constructor");
Object.defineProperty(DOMStringList.prototype, "constructor", {
  value: constructor,
  writable: true,
  configurable: true,
});
idl(DOMStringList);

export function domStringList(values: Iterable<string>): DOMStringList {
  return new DOMStringList(LIST, [...values]);
}
