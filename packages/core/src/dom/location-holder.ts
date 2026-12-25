type Member = {
  descriptor: PropertyDescriptor;
  hold: (holder: object, read: () => object | null) => void;
  install: (global: object, read: () => object | null) => void;
};

type State = Record<"window" | "document" | "windowDocument", Member>;

const SHARED = Symbol.for("nativium.location");

function unforgeable(name: "location" | "document"): Member {
  const readers = new WeakMap<object, () => object | null>();
  let installing: (() => object | null) | null = null;
  const valueOf = (holder: unknown): object | null => {
    const receiver = holder ?? globalThis;
    if (installing != null) {
      readers.set(receiver, installing);
      return null;
    }
    const read = readers.get(receiver);
    if (read == null) throw new TypeError("Illegal invocation");
    return read();
  };
  class Holder {
    get [name](): object | null {
      return valueOf(this);
    }

    set [name](value: unknown) {
      const location = valueOf(this);
      if (location == null)
        throw new TypeError("Cannot set properties of null (setting 'href')");
      Reflect.set(location, "href", value);
    }
  }
  const descriptor: PropertyDescriptor = {
    ...Object.getOwnPropertyDescriptor(Holder.prototype, name),
    enumerable: true,
    configurable: false,
  };
  if (name === "document") delete descriptor.set;
  return {
    descriptor,
    hold: (holder, read) => {
      readers.set(holder, read);
    },
    install: (global, read) => {
      readers.set(global, read);
      Object.defineProperty(global, name, descriptor);
      installing = read;
      Reflect.get(global, name);
      installing = null;
    },
  };
}

const state = ((): State => {
  const existing: unknown = Reflect.get(globalThis, SHARED);
  if (existing != null) return existing as State;
  const created: State = {
    window: unforgeable("location"),
    document: unforgeable("location"),
    windowDocument: unforgeable("document"),
  };
  Reflect.set(globalThis, SHARED, created);
  return created;
})();

export const {
  window: windowLocation,
  document: documentLocation,
  windowDocument,
} = state;
