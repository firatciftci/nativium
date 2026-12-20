import type { SNElement } from "#renderer";
import { readAttribute, slots } from "#renderer";
import { DOMException, invokeOn } from "#web/events";
import { idl } from "#web/idl";

const TOKEN = Symbol("DOMStringMap");
const ATTRIBUTE_INVALID = /[\0\t\n\f\r />=]/;

export class DOMStringMap {
  constructor(token?: symbol) {
    if (token !== TOKEN)
      throw new TypeError(
        "Failed to construct 'DOMStringMap': Illegal constructor",
      );
  }
}

idl(DOMStringMap);

function propertyOf(attribute: string): string | null {
  if (!attribute.startsWith("data-") || /[A-Z]/.test(attribute)) return null;
  return attribute
    .slice(5)
    .replaceAll(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function failure(name: string): string {
  return `Failed to set a named property '${name}' on 'DOMStringMap': `;
}

function attributeOf(owner: SNElement, name: string): string | undefined {
  for (const attribute of slots(owner).attributes.keys())
    if (propertyOf(attribute) === name) return attribute;
  return undefined;
}

function write(owner: SNElement, name: string, value: unknown): void {
  if (typeof value === "symbol")
    throw new TypeError(
      `${failure(name)}Cannot convert a Symbol value to a string`,
    );
  if (/-[a-z]/.test(name))
    throw new DOMException(
      `${failure(name)}'${name}' is not a valid property name.`,
      "SyntaxError",
    );
  const attribute = `data-${name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
  if (ATTRIBUTE_INVALID.test(attribute))
    throw new DOMException(
      `${failure(name)}'${attribute}' is not a valid attribute name.`,
      "InvalidCharacterError",
    );
  invokeOn(owner, "setAttribute", attribute, String(value));
}

export function createStringMap(owner: SNElement): DOMStringMap {
  const target = new DOMStringMap(TOKEN);
  const named = (key: string | symbol): string | undefined =>
    typeof key === "string" ? attributeOf(owner, key) : undefined;
  return new Proxy(target, {
    get: (object, key, receiver): unknown => {
      const attribute = named(key);
      return attribute == null
        ? Reflect.get(object, key, receiver)
        : readAttribute(owner, attribute);
    },
    set: (object, key, value: unknown, receiver) => {
      if (typeof key === "symbol")
        return Reflect.set(object, key, value, receiver);
      write(owner, key, value);
      return true;
    },
    has: (object, key) => named(key) != null || Reflect.has(object, key),
    deleteProperty: (object, key) => {
      const attribute = named(key);
      if (attribute == null) return Reflect.deleteProperty(object, key);
      invokeOn(owner, "removeAttribute", attribute);
      return true;
    },
    ownKeys: (object) => [
      ...[...slots(owner).attributes.keys()]
        .map((attribute) => propertyOf(attribute))
        .filter((name) => name != null),
      ...Reflect.ownKeys(object),
    ],
    getOwnPropertyDescriptor: (object, key) => {
      const attribute = named(key);
      return attribute == null
        ? Reflect.getOwnPropertyDescriptor(object, key)
        : {
            value: readAttribute(owner, attribute),
            writable: true,
            enumerable: true,
            configurable: true,
          };
    },
    defineProperty: (object, key, descriptor) => {
      if (typeof key === "symbol" || !("value" in descriptor))
        return Reflect.defineProperty(object, key, descriptor);
      write(owner, key, descriptor.value);
      return true;
    },
    preventExtensions: () => {
      throw new TypeError("Cannot prevent extensions");
    },
  });
}
