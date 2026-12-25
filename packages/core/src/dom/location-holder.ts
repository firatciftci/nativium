type LocationMember = {
  descriptor: PropertyDescriptor;
  hold: (holder: object, read: () => object | null) => void;
  install: (global: object, read: () => object | null) => void;
};

type State = { window: LocationMember; document: LocationMember };

const SHARED = Symbol.for("nativium.location");

function locationMember(): LocationMember {
  const readers = new WeakMap<object, () => object | null>();
  let installing: (() => object | null) | null = null;
  const locationOf = (holder: unknown): object | null => {
    const receiver = holder ?? globalThis;
    if (installing != null) {
      readers.set(receiver, installing);
      return null;
    }
    const read = readers.get(receiver);
    if (read == null) throw new TypeError("Illegal invocation");
    return read();
  };
  class LocationHolder {
    get location(): object | null {
      return locationOf(this);
    }

    set location(value: unknown) {
      const location = locationOf(this);
      if (location == null)
        throw new TypeError("Cannot set properties of null (setting 'href')");
      Reflect.set(location, "href", value);
    }
  }
  const descriptor = {
    ...Object.getOwnPropertyDescriptor(LocationHolder.prototype, "location"),
    enumerable: true,
    configurable: false,
  };
  return {
    descriptor,
    hold: (holder, read) => {
      readers.set(holder, read);
    },
    install: (global, read) => {
      readers.set(global, read);
      Object.defineProperty(global, "location", descriptor);
      installing = read;
      Reflect.get(global, "location");
      installing = null;
    },
  };
}

const state = ((): State => {
  const existing: unknown = Reflect.get(globalThis, SHARED);
  if (existing != null) return existing as State;
  const created: State = {
    window: locationMember(),
    document: locationMember(),
  };
  Reflect.set(globalThis, SHARED, created);
  return created;
})();

export const { window: windowLocation, document: documentLocation } = state;
