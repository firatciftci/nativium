import { idl, slotted } from "#web/idl";

export const INTERNAL = Symbol("credentials");

export type Dictionary = Record<string, unknown>;

export function illegal(name: string): TypeError {
  return new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

export class Reader {
  private readonly prefix: string;

  constructor(prefix: string) {
    this.prefix = prefix;
  }

  dictionary(value: unknown, path: Array<string>): Dictionary | null {
    if (value == null) return null;
    if (typeof value !== "object" && typeof value !== "function")
      throw new TypeError(
        `${this.at(path)}The provided value is not of type '${path.at(-1) ?? ""}'.`,
      );
    return value as Dictionary;
  }

  at(path: Array<string>): string {
    let text = this.prefix;
    for (let index = 0; index + 1 < path.length; index += 2)
      text += `Failed to read the '${path[index + 1] ?? ""}' property from '${path[index] ?? ""}': `;
    return text;
  }

  required(
    dictionary: Dictionary,
    owner: string,
    name: string,
    path: Array<string>,
  ): unknown {
    const value = dictionary[name];
    if (value === undefined)
      throw new TypeError(
        `${this.at([...path, owner, name])}Required member is undefined.`,
      );
    return value;
  }

  bytes(value: unknown, path: Array<string>): Uint8Array<ArrayBuffer> {
    if (value instanceof ArrayBuffer)
      return Uint8Array.from(new Uint8Array(value));
    if (ArrayBuffer.isView(value))
      return Uint8Array.from(
        new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
      );
    throw new TypeError(
      `${this.at(path)}The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.`,
    );
  }

  list(value: unknown, path: Array<string>): Array<unknown> {
    const iterator =
      value != null && typeof value === "object"
        ? (Reflect.get(value, Symbol.iterator) as unknown)
        : undefined;
    if (typeof iterator !== "function")
      throw new TypeError(
        `${this.at(path)}The provided value cannot be converted to a sequence.`,
      );
    return [...(value as Iterable<unknown>)];
  }
}

const credentials = slotted<{ id: string; type: string }>();

export class Credential {
  static async isConditionalMediationAvailable(): Promise<boolean> {
    return false;
  }

  constructor(...args: Array<unknown>) {
    const [token, id, type] = args;
    if (token !== INTERNAL) throw illegal(new.target.name);
    credentials.slots.set(this, { id: String(id), type: String(type) });
  }

  get id(): string {
    return credentials.slot(this).id;
  }

  get type(): string {
    return credentials.slot(this).type;
  }
}

idl(Credential);
