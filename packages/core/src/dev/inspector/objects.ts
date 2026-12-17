export type RemoteObject = {
  type: string;
  subtype?: string;
  className?: string;
  description?: string;
  value?: unknown;
  unserializableValue?: string;
  objectId?: string;
  preview?: ObjectPreview;
};

type ObjectPreview = {
  type: string;
  subtype?: string;
  description?: string;
  overflow: boolean;
  properties: Array<{
    name: string;
    type: string;
    value?: string;
    subtype?: string;
  }>;
};

export type ExceptionDetails = {
  exceptionId: number;
  text: string;
  lineNumber: number;
  columnNumber: number;
  exception: RemoteObject;
};

const PREVIEW_PROPERTIES = 5;

function className(value: object): string {
  const constructor: unknown = Reflect.get(value, "constructor");
  if (typeof constructor === "function" && constructor.name !== "")
    return constructor.name;
  return "Object";
}

function nodeDescription(node: Node): string {
  if (!(node instanceof Element)) return node.nodeName;
  const id = node.id === "" ? "" : `#${node.id}`;
  const classes = [...node.classList].map((name) => `.${name}`).join("");
  return `${node.localName}${id}${classes}`;
}

function subtypeOf(value: object): string | undefined {
  if (Array.isArray(value) || ArrayBuffer.isView(value))
    return ArrayBuffer.isView(value) ? "typedarray" : "array";
  if (value instanceof Error) return "error";
  if (value instanceof RegExp) return "regexp";
  if (value instanceof Date) return "date";
  if (value instanceof Map) return "map";
  if (value instanceof Set) return "set";
  if (value instanceof WeakMap) return "weakmap";
  if (value instanceof WeakSet) return "weakset";
  if (value instanceof Promise) return "promise";
  if (typeof Node === "function" && value instanceof Node) return "node";
  return undefined;
}

function describe(value: object, subtype: string | undefined): string {
  switch (subtype) {
    case "array": {
      return `Array(${(value as Array<unknown>).length})`;
    }
    case "typedarray": {
      return `${className(value)}(${(value as Uint8Array).length})`;
    }
    case "error": {
      return (value as Error).stack ?? String(value);
    }
    case "regexp": {
      return String(value);
    }
    case "date": {
      return (value as Date).toString();
    }
    case "map": {
      return `Map(${(value as Map<unknown, unknown>).size})`;
    }
    case "set": {
      return `Set(${(value as Set<unknown>).size})`;
    }
    case "node": {
      return nodeDescription(value as Node);
    }
    default: {
      return typeof value === "function" ? String(value) : className(value);
    }
  }
}

function unserializable(value: number | bigint): string | undefined {
  if (typeof value === "bigint") return `${value}n`;
  if (Number.isNaN(value)) return "NaN";
  if (value === Infinity) return "Infinity";
  if (value === -Infinity) return "-Infinity";
  if (Object.is(value, -0)) return "-0";
  return undefined;
}

function primitive(value: unknown): RemoteObject | null {
  if (value === null) return { type: "object", subtype: "null", value: null };
  switch (typeof value) {
    case "undefined": {
      return { type: "undefined" };
    }
    case "string":
    case "boolean": {
      return { type: typeof value, value };
    }
    case "number":
    case "bigint": {
      const special = unserializable(value);
      return special == null
        ? { type: typeof value, value, description: String(value) }
        : {
            type: typeof value,
            unserializableValue: special,
            description: special,
          };
    }
    case "symbol": {
      return { type: "symbol", description: value.toString() };
    }
    default: {
      return null;
    }
  }
}

function shortValue(value: unknown): {
  type: string;
  value?: string;
  subtype?: string;
} {
  const simple = primitive(value);
  if (simple != null)
    return {
      type: simple.type,
      ...(simple.subtype != null && { subtype: simple.subtype }),
      value: simple.description ?? String(simple.value),
    };
  const object = value as object;
  const subtype = subtypeOf(object);
  return {
    type: typeof value === "function" ? "function" : "object",
    ...(subtype != null && { subtype }),
    value: typeof value === "function" ? "" : describe(object, subtype),
  };
}

function preview(value: object, subtype: string | undefined): ObjectPreview {
  const keys = Object.keys(value);
  const properties: ObjectPreview["properties"] = [];
  for (const key of keys.slice(0, PREVIEW_PROPERTIES)) {
    let property: unknown;
    try {
      property = Reflect.get(value, key);
    } catch {
      continue;
    }
    properties.push({ name: key, ...shortValue(property) });
  }
  return {
    type: "object",
    ...(subtype != null && { subtype }),
    description: describe(value, subtype),
    overflow: keys.length > PREVIEW_PROPERTIES,
    properties,
  };
}

export class Objects {
  private readonly values = new Map<string, unknown>();
  private readonly groups = new Map<string, Set<string>>();
  private nextId = 0;

  private property(
    key: string,
    descriptor: PropertyDescriptor,
    isOwn: boolean,
    isPreviewed: boolean,
  ): Record<string, unknown> {
    const entry: Record<string, unknown> = {
      name: key,
      configurable: descriptor.configurable === true,
      enumerable: descriptor.enumerable === true,
      isOwn,
    };
    if ("value" in descriptor)
      return {
        ...entry,
        value: this.wrap(descriptor.value, { preview: isPreviewed }),
        writable: descriptor.writable === true,
      };
    const getter: unknown = Reflect.get(descriptor, "get");
    const setter: unknown = Reflect.get(descriptor, "set");
    return {
      ...entry,
      ...(getter != null && { get: this.wrap(getter) }),
      ...(setter != null && { set: this.wrap(setter) }),
    };
  }

  wrap(
    value: unknown,
    options: {
      group?: string | undefined;
      byValue?: boolean;
      preview?: boolean;
    } = {},
  ): RemoteObject {
    const simple = primitive(value);
    if (simple != null) return simple;
    const object = value as object;
    const subtype = subtypeOf(object);
    const type = typeof value === "function" ? "function" : "object";
    if (options.byValue === true) {
      try {
        return {
          type,
          ...(subtype != null && { subtype }),
          value: structuredClone(value),
        };
      } catch {}
    }
    const objectId = String(++this.nextId);
    this.values.set(objectId, value);
    if (options.group != null) {
      const group = this.groups.get(options.group) ?? new Set<string>();
      group.add(objectId);
      this.groups.set(options.group, group);
    }
    return {
      type,
      ...(subtype != null && { subtype }),
      className: className(object),
      description: describe(object, subtype),
      objectId,
      ...(options.preview === true &&
        type === "object" &&
        subtype !== "node" && { preview: preview(object, subtype) }),
    };
  }

  get(objectId: string): unknown {
    if (!this.values.has(objectId))
      throw new Error("could not find object with given id");
    return this.values.get(objectId);
  }

  release(objectId: string): void {
    this.values.delete(objectId);
  }

  releaseGroup(name: string): void {
    const group = this.groups.get(name) ?? [];
    for (const objectId of group) this.values.delete(objectId);
    this.groups.delete(name);
  }

  argument(argument: {
    value?: unknown;
    unserializableValue?: string;
    objectId?: string;
  }): unknown {
    if (argument.objectId != null) return this.get(argument.objectId);
    if (argument.unserializableValue != null) {
      const text = argument.unserializableValue;
      if (text.endsWith("n")) return BigInt(text.slice(0, -1));
      return text === "-0" ? -0 : Number(text);
    }
    return argument.value;
  }

  properties(
    objectId: string,
    isOwn: boolean,
    isPreviewed: boolean,
  ): Array<Record<string, unknown>> {
    const target = this.get(objectId);
    if (
      typeof target !== "function" &&
      (typeof target !== "object" || target == null)
    )
      return [];
    const result: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    const levels: Array<object> = [target];
    if (!isOwn)
      for (
        let current = Object.getPrototypeOf(target) as object | null;
        current != null;
        current = Object.getPrototypeOf(current) as object | null
      )
        levels.push(current);
    for (const [depth, level] of levels.entries()) {
      const keys = Object.getOwnPropertyNames(level).filter(
        (key) => !seen.has(key),
      );
      for (const key of keys) {
        seen.add(key);
        const descriptor = Object.getOwnPropertyDescriptor(level, key);
        if (descriptor != null)
          result.push(this.property(key, descriptor, depth === 0, isPreviewed));
      }
    }
    const prototype = Object.getPrototypeOf(target) as object | null;
    if (isOwn && prototype != null)
      result.push({
        name: "__proto__",
        configurable: true,
        enumerable: false,
        isOwn: true,
        value: this.wrap(prototype),
      });
    return result;
  }
}

const exceptions = { next: 0 };

export function exceptionDetails(
  error: unknown,
  objects: Objects,
  text = "Uncaught",
): ExceptionDetails {
  return {
    exceptionId: ++exceptions.next,
    text,
    lineNumber: 0,
    columnNumber: 0,
    exception: objects.wrap(error),
  };
}
