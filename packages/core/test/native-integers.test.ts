import { readFileSync } from "node:fs";
import path from "node:path";
import { runInThisContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Descriptor } from "#native/types";
import { launch } from "#headless";
import { SURFACE_ATTRIBUTE, VIEW_ATTRIBUTE } from "#native-bridge";
import { descriptor } from "#native/generate-js";
import { defineModule } from "#native/module";
import { parseSpec } from "#native/spec";
import { defineView } from "#native/view";
import { defineModule as defineWebModule } from "#native/web-module";
import { webView } from "#native/web-view";
import { Reader } from "#native/wire";
import FileSystem from "#web/file-system.native";

const specs = path.join(import.meta.dirname, "fixtures", "specs");

type Dial = { turns: number; turn: (by: unknown) => void };

type Scale = {
  level: unknown;
  nudge: (...by: Array<unknown>) => void;
  later: (by: unknown) => Promise<void>;
  sound: (tone: unknown) => void;
  resize: (name: string, size: unknown) => void;
  all: (values: Array<unknown>) => void;
  maybe: (...value: Array<unknown>) => void;
  named: (table: Record<string, unknown>) => void;
  draw: (shape: unknown) => void;
  frame: (target: unknown) => void;
  each: (step: () => unknown) => void;
  on: (type: string, listener: () => unknown) => () => void;
};

type Loaded = {
  scale: Scale;
  Dial: new (limit: unknown) => Dial;
  calls: Array<Array<unknown>>;
  host: Record<string, unknown>;
};

function compile(
  file: string,
  isDev: boolean,
): { descriptor: Descriptor; classes: Record<string, unknown> } {
  const source = path.join(specs, file);
  return compileText(source, readFileSync(source, "utf8"), isDev);
}

function compileText(
  file: string,
  text: string,
  isDev: boolean,
): ReturnType<typeof compile> {
  const spec = parseSpec(file, text);
  if (spec == null) throw new Error(`${file} has no spec`);
  const { prelude, value } = descriptor(spec, isDev);
  const classes: Record<string, unknown> = {};
  const made = runInThisContext(
    `(() => {\nvar Dial, GaugeInstance, MeterInstance;\n${prelude}\nreturn ${value};\n})()`,
  ) as Descriptor;
  return {
    descriptor: {
      ...made,
      define: (name, found) => {
        classes[name] = found;
      },
    },
    classes,
  };
}

function implementation(calls: Array<Array<unknown>>): {
  module: Record<string, unknown>;
  Dial: new (limit: unknown) => object;
} {
  const record =
    (name: string) =>
    (...args: Array<unknown>): void => {
      calls.push([name, ...args]);
    };
  return {
    module: {
      level: 0,
      nudge: record("nudge"),
      later: async (by: unknown) => record("later")(by),
      sound: record("sound"),
      resize: record("resize"),
      all: record("all"),
      maybe: record("maybe"),
      named: record("named"),
      draw: record("draw"),
      frame: record("frame"),
      each: record("each"),
    },
    Dial: class {
      #turns: unknown = 0;

      constructor(limit: unknown) {
        calls.push(["new Dial", limit]);
      }

      get turns(): unknown {
        return this.#turns;
      }

      set turns(value: unknown) {
        this.#turns = value;
        calls.push(["turns", value]);
      }

      turn(by: unknown): void {
        calls.push(["turn", by]);
      }

      close(): void {
        calls.push(["close"]);
      }
    },
  };
}

function native(isDev: boolean, isWorker: boolean): Loaded {
  const { descriptor, classes } = compile("scale.native.ts", isDev);
  const calls: Array<Array<unknown>> = [];
  let scratch = new ArrayBuffer(0);
  const host: Record<string, unknown> = {
    platform: "ios",
    ...(isWorker && { worker: {} }),
    nativeModule: () => 100,
    nativeScratch: (size: number) => {
      scratch = new ArrayBuffer(size);
      return scratch;
    },
    nativeObserve: () => {},
    nativeControl: () => 0,
    nativeCall: (id: number, ...args: Array<unknown>) => {
      const slot = descriptor.slots[id - 100];
      const reader = new Reader(scratch);
      const written: Record<string, () => unknown> = {
        resize: () => reader.i32(),
        all: () => reader.arr((each) => each.i32()),
        maybe: () => reader.opt((each) => each.i32(), undefined),
        named: () => reader.dict((each) => each.i32()),
        draw: () => reader.u8(),
      };
      const name = slot?.name ?? "";
      const read = written[name];
      calls.push([name, ...args, ...(read == null ? [] : [read()])]);
      if (slot?.k === "f" && slot.async)
        (host.nativeSettle as (call: unknown, isOk: boolean) => void)(
          args[0],
          true,
        );
      return slot?.k === "c" ? 7 : undefined;
    },
  };
  vi.stubGlobal("Element", class {});
  vi.stubGlobal("__nativium", host);
  const scale = Reflect.apply(defineModule, null, [
    "Scale",
    {},
    { ...descriptor, workers: true },
  ]) as Scale;
  return { scale, Dial: classes.Dial as Loaded["Dial"], calls, host };
}

const started: Array<{ destroy: () => unknown }> = [];

afterEach(async () => {
  for (const app of started.splice(0)) await app.destroy();
  vi.unstubAllGlobals();
});

function headless(isDev: boolean): Loaded {
  const calls: Array<Array<unknown>> = [];
  const { module, Dial } = implementation(calls);
  const app = launch(() => {}, { modules: { Scale: { ...module, Dial } } });
  started.push(app);
  const { descriptor, classes } = compile("scale.native.ts", isDev);
  const scale = Reflect.apply(defineModule, null, [
    "Scale",
    {},
    descriptor,
  ]) as Scale;
  return { scale, Dial: classes.Dial as Loaded["Dial"], calls, host: {} };
}

function web(isDev: boolean): Loaded {
  const calls: Array<Array<unknown>> = [];
  const { module, Dial } = implementation(calls);
  const { descriptor, classes } = compile("scale.native.ts", isDev);
  const scale = Reflect.apply(defineWebModule, null, [
    "Scale",
    { web: { default: module, Dial } },
    descriptor,
  ]) as Scale;
  return { scale, Dial: classes.Dial as Loaded["Dial"], calls, host: {} };
}

const hosts: Array<[string, () => Loaded]> = [
  ["a native host in release", () => native(false, false)],
  ["a native host in development", () => native(true, false)],
  ["a worker on a native host in release", () => native(false, true)],
  ["the headless host", () => headless(true)],
  ["the headless host in release", () => headless(false)],
  ["the web", () => web(true)],
  ["the web in release", () => web(false)],
];

const WRONG: Array<[unknown, string]> = [
  [NaN, "NaN"],
  [Infinity, "Infinity"],
  [-Infinity, "-Infinity"],
  [1e300, "1e+300"],
  [1.5, "1.5"],
  [2 ** 31, "2147483648"],
  [-(2 ** 31) - 1, "-2147483649"],
  ["5", '"5"'],
  [undefined, "undefined"],
  [1n, "1n"],
];

function typeError(message: string): unknown {
  return expect.objectContaining({ name: "TypeError", message });
}

it("gives an empty value for a call to a view that closed with its page", () => {
  const { descriptor } = compileText(
    "inline.native.ts",
    `import type { Int } from "@nativium/core/native";
import { defineView } from "@nativium/core/native";
export type Tone = "calm" | "loud";
export interface Part { name: string; tone: Tone; data: ArrayBuffer }
export interface Reading { level: number; isOn: boolean; parts: Array<Part>; last: Part; next?: Part }
export interface Meter { props: { label: string }; events: {}; methods: { level(): number; count(): Int; isOn(): boolean; label(): string; tone(): Tone; bytes(): ArrayBuffer; all(): Array<Part>; maybe(): Part | null; reading(): Reading; ping(): void } }
export default defineView<Meter>("Meter", {});`,
    false,
  );
  let isClosed = false;
  vi.stubGlobal("__nativium", {
    platform: "ios",
    nativeModule: () => 100,
    nativeScratch: (size: number) => new ArrayBuffer(size),
    nativeObserve: () => {},
    nativeControl: () => 0,
    nativeCall: () => (isClosed ? undefined : 7),
  });
  const meter = Reflect.apply(defineView, null, ["Meter", {}, descriptor]) as {
    mount: (
      element: object,
      props: object,
    ) => { methods: Record<string, () => unknown> } | null;
  };
  const element = { setAttribute: vi.fn(), removeAttribute: vi.fn() };
  const methods = meter.mount(element, { label: "a" })?.methods ?? {};
  isClosed = true;
  const part = { name: "", tone: "calm", data: new ArrayBuffer(0) };
  expect(
    Object.fromEntries(
      Object.entries(methods).map(([name, method]) => [name, method()]),
    ),
  ).toEqual({
    level: 0,
    count: 0,
    isOn: false,
    label: "",
    tone: "calm",
    bytes: new ArrayBuffer(0),
    all: [],
    maybe: null,
    reading: { level: 0, isOn: false, parts: [], last: part },
    ping: undefined,
  });
});

it("answers native code with an error when a callback returns no Int", () => {
  const { scale, host } = native(false, false);
  let scratch = new ArrayBuffer(0);
  const grown = host.nativeScratch as (size: number) => ArrayBuffer;
  host.nativeScratch = (size: number) => {
    scratch = grown(size);
    return scratch;
  };
  const ids: Array<number> = [];
  const call = host.nativeCall as (
    id: number,
    ...args: Array<unknown>
  ) => unknown;
  host.nativeCall = (id: number, ...args: Array<unknown>) => {
    ids.push(Number(args[0]));
    return call(id, ...args);
  };
  scale.each(() => NaN);
  const length = (host.nativeInvoke as (id: number, data: null) => number)(
    ids[0] ?? 0,
    null,
  );
  const reader = new Reader(scratch, length);
  expect([reader.u8(), reader.str(), reader.str()]).toEqual([
    1,
    "TypeError",
    "expected a 32-bit integer, got NaN",
  ]);
});

it("answers native code with the callback's result after the callback calls the module", () => {
  const { scale, host } = native(false, false);
  let scratch = new ArrayBuffer(0);
  const grown = host.nativeScratch as (size: number) => ArrayBuffer;
  host.nativeScratch = (size: number) => {
    scratch = grown(size);
    return scratch;
  };
  const ids: Array<number> = [];
  const call = host.nativeCall as (
    id: number,
    ...args: Array<unknown>
  ) => unknown;
  host.nativeCall = (id: number, ...args: Array<unknown>) => {
    ids.push(Number(args[0]));
    return call(id, ...args);
  };
  scale.each(() => {
    scale.resize("a", { width: 1, ratio: 2 });
    return 5;
  });
  const length = (host.nativeInvoke as (id: number, data: null) => number)(
    ids[0] ?? 0,
    null,
  );
  const reader = new Reader(scratch, length);
  expect([length, reader.u8(), reader.i32()]).toEqual([5, 0, 5]);
});

it("checks the arguments after a callback before it registers the callback", () => {
  const { descriptor } = compileText(
    "inline.native.ts",
    `import type { Int } from "@nativium/core/native";\nimport { defineModule } from "@nativium/core/native";\nexport interface A { each(step: () => void, count: Int): void }\nexport default defineModule<A>("A", {});`,
    false,
  );
  const slot = descriptor.slots[0];
  if (slot == null || !("make" in slot)) throw new Error("no method");
  const callback = vi.fn(() => 1);
  const nativeCall = vi.fn();
  const each = slot.make(
    {
      h: { nativeCall },
      w: () => ({}),
      callback,
      int: (value: unknown) => {
        if (value !== 2) throw new TypeError("no Int");
        return value;
      },
      fail: (error: unknown) => {
        throw error;
      },
    } as never,
    0,
  ) as (step: () => void, count: number) => void;
  expect(() => each(() => {}, NaN)).toThrow("no Int");
  expect(callback).not.toHaveBeenCalled();
  each(() => {}, 2);
  expect(nativeCall.mock.calls).toEqual([[0, 1, 2]]);
});

it("gives native code no answer when a listener returns no Int, as when nothing listens, and reports the error", () => {
  const { scale, host } = native(false, false);
  let scratch = new ArrayBuffer(0);
  const grown = host.nativeScratch as (size: number) => ArrayBuffer;
  host.nativeScratch = (size: number) => {
    scratch = grown(size);
    return scratch;
  };
  const { descriptor } = compile("scale.native.ts", false);
  const slot = descriptor.slots.findIndex((each) => each.name === "asked");
  const uncaught: Array<unknown> = [];
  const ask = (): number | null => {
    const emit = host.nativeEmit as (id: number, data: null) => unknown;
    let length: unknown;
    try {
      length = emit(100 + slot, null);
    } catch (error) {
      uncaught.push(error);
    }
    return typeof length === "number"
      ? new Reader(scratch, length).i32()
      : null;
  };
  let answer: unknown = 7;
  const stop = scale.on("asked", () => answer);
  expect(ask()).toBe(7);
  for (const bad of [NaN, 1.5, 2 ** 31, "7"]) {
    answer = bad;
    expect(ask()).toBeNull();
  }
  expect(uncaught).toEqual(
    ["NaN", "1.5", "2147483648", '"7"'].map((shown) =>
      typeError(
        `Scale.asked: the answer must be a 32-bit integer, got ${shown}`,
      ),
    ),
  );
  answer = -0;
  expect(ask()).toBe(0);
  stop();
  expect(ask()).toBeNull();
  expect(uncaught).toHaveLength(4);
});

it("takes file positions and sizes past 2 GiB, while one read holds less", () => {
  const { host } = native(false, false);
  const calls: Array<Array<unknown>> = [];
  const call = (_: number, ...args: Array<unknown>): ArrayBuffer => {
    calls.push(args);
    return new ArrayBuffer(16);
  };
  host.nativeCall = call;
  host.nativeCallDirect = call;
  const far = 3 * 2 ** 30;
  FileSystem.read(1, far, 4);
  FileSystem.write(1, far, new ArrayBuffer(4));
  FileSystem.truncate(1, far);
  expect(calls.map((args) => args[1])).toEqual([far, far, far]);
  expect(() => FileSystem.read(1, 0, far)).toThrow(
    typeError(
      "sn.fs.read: argument 3 (length) must be a 32-bit integer, got 3221225472",
    ),
  );
});

describe.each(hosts)("an Int on %s", (_, load) => {
  it.each(WRONG)("refuses %s in every position", async (value, shown) => {
    const { scale, Dial, calls } = load();
    const dial = new Dial(1);
    calls.length = 0;
    const wrong = `must be a 32-bit integer, got ${shown}`;
    expect(() => scale.nudge(value)).toThrow(
      typeError(`Scale.nudge: argument 1 (by) ${wrong}`),
    );
    await expect(scale.later(value)).rejects.toEqual(
      typeError(`Scale.later: argument 1 (by) ${wrong}`),
    );
    expect(() => {
      scale.level = value;
    }).toThrow(typeError(`Scale.level ${wrong}`));
    expect(() => scale.resize("a", { width: value, ratio: 1 })).toThrow(
      typeError(`Scale.resize: argument 2 (size) .width ${wrong}`),
    );
    expect(() => scale.all([1, value])).toThrow(
      typeError(`Scale.all: argument 1 (values) [1] ${wrong}`),
    );
    expect(() => scale.named({ a: value })).toThrow(
      typeError(`Scale.named: argument 1 (table) ["a"] ${wrong}`),
    );
    expect(() => scale.draw({ kind: "grid", cells: value })).toThrow(
      typeError(`Scale.draw: argument 1 (shape) .cells ${wrong}`),
    );
    if (value !== undefined)
      expect(() => scale.maybe(value)).toThrow(
        typeError(`Scale.maybe: argument 1 (value) ${wrong}`),
      );
    expect(() => new Dial(value)).toThrow(
      typeError(`Scale.Dial: argument 1 (limit) ${wrong}`),
    );
    expect(() => dial.turn(value)).toThrow(
      typeError(`Scale.Dial.turn: argument 1 (by) ${wrong}`),
    );
    expect(() => {
      dial.turns = value as number;
    }).toThrow(typeError(`Scale.Dial.turns ${wrong}`));
    expect(calls).toEqual([]);
  });

  it("refuses a value outside an enum or a union, and a value that isn't an element", () => {
    const { scale, calls } = load();
    for (const [value, shown] of [
      [NaN, "NaN"],
      [null, "null"],
      ["div", '"div"'],
    ])
      expect(() => scale.frame(value)).toThrow(
        typeError(
          `Scale.frame: argument 1 (target) must be an Element, got ${shown}`,
        ),
      );
    expect(() => scale.sound("soft")).toThrow(
      typeError(
        'Scale.sound: argument 1 (tone) must be "calm" or "loud", got "soft"',
      ),
    );
    expect(() =>
      scale.resize("a", { width: 1, ratio: 1, tone: "soft" }),
    ).toThrow(
      typeError(
        'Scale.resize: argument 2 (size) .tone must be "calm" or "loud", got "soft"',
      ),
    );
    expect(() => scale.draw({ kind: "oval" })).toThrow(
      typeError(
        'Scale.draw: argument 1 (shape) .kind must be "circle" or "grid", got "oval"',
      ),
    );
    expect(calls).toEqual([]);
  });

  it("passes the whole range, passes -0 as 0, and leaves plain numbers alone", async () => {
    const { scale, Dial, calls } = load();
    for (const value of [-(2 ** 31), -1, 0, 2 ** 31 - 1]) {
      calls.length = 0;
      scale.nudge(value);
      await scale.later(value);
      scale.all([value]);
      scale.maybe(value);
      new Dial(value).turn(value);
      expect(calls.map((call) => call.at(-1))).toEqual([
        value,
        value,
        [value],
        value,
        value,
        value,
      ]);
    }
    calls.length = 0;
    scale.nudge(-0);
    scale.all([-0]);
    scale.resize("a", { width: -0, ratio: NaN });
    scale.draw({ kind: "circle", radius: 1.5 });
    scale.maybe();
    const [nudged, listed, resized] = calls.map((call) => call.at(-1));
    const width =
      typeof resized === "number"
        ? resized
        : (resized as { width: number }).width;
    expect([nudged, (listed as Array<number>)[0], width]).toStrictEqual([
      0, 0, 0,
    ]);
    expect(calls).toHaveLength(5);
  });
});

it("checks the methods and props of a view on the web", () => {
  const { descriptor } = compile("gauge.native.ts", false);
  const nudged: Array<unknown> = [];
  const mount = webView(
    "Gauge",
    {
      default: () => ({
        methods: {
          nudge: (by: unknown) => {
            nudged.push(by);
          },
        },
        update: () => {},
        close: () => {},
      }),
    },
    descriptor,
  );
  const element = {} as HTMLElement;
  const props = { level: 1.5, tone: "calm", legend: null, pointer: null };
  const view = mount(element, props);
  const { nudge } = view.methods as { nudge: (by: unknown) => void };
  nudge(2);
  expect(() => nudge(NaN)).toThrow(
    typeError(
      "Gauge.GaugeInstance.nudge: argument 1 (by) must be a 32-bit integer, got NaN",
    ),
  );
  expect(nudged).toEqual([2]);
  expect(() => view.update({ ...props, tone: "soft" } as never)).toThrow(
    typeError(
      'Gauge.GaugeInstance.update: argument 2 (props) .tone must be "calm" or "loud", got "soft"',
    ),
  );
});

it("refuses a spec whose choices don't fit in one byte", () => {
  const values = Array.from({ length: 257 }, (_, index) => `"v${index}"`);
  expect(() =>
    parseSpec(
      "inline.native.ts",
      `import { defineModule } from "@nativium/core/native";\nexport interface A { pick(one: ${values.join(" | ")}): void }\nexport default defineModule<A>("A", {});`,
    ),
  ).toThrow("has more than 256 choices");
});

it("hands over the same arrays, records, and maps, and copies one only to turn a -0 into 0", () => {
  const { scale, calls } = web(false);
  const list = [1, 2];
  const size = { width: 1, ratio: -0, extra: "kept" };
  const table = { a: 1 };
  const shape = { kind: "grid", cells: 1, extra: "kept" };
  scale.all(list);
  scale.resize("a", size);
  scale.named(table);
  scale.draw(shape);
  expect(calls.map((call) => call.at(-1))).toSatisfy(
    (seen: Array<unknown>) =>
      seen[0] === list &&
      seen[1] === size &&
      seen[2] === table &&
      seen[3] === shape,
  );
  calls.length = 0;
  const zeros = [1, -0];
  class Computed {
    width = -0;
    get ratio(): number {
      return 2;
    }
  }
  scale.all(zeros);
  scale.resize("a", { ...size, width: -0 });
  scale.resize("a", new Computed());
  scale.named({ a: -0, b: 1 });
  scale.draw({ ...shape, cells: -0 });
  expect(calls.map((call) => call.at(-1))).toStrictEqual([
    [1, 0],
    { width: 0, ratio: -0, extra: "kept" },
    { width: 0, ratio: 2 },
    { a: 0, b: 1 },
    { kind: "grid", cells: 0, extra: "kept" },
  ]);
  expect(Object.is(zeros[1], -0)).toBe(true);
});

const turned: Array<unknown> = [];

class Base {
  turn(by: unknown): void {
    turned.push([this instanceof Base, by]);
  }
}

class Inheriting extends Base {
  turns = 1;
}

class Fields {
  #turned = 0;
  turns = 1;
  turn = (by: unknown): void => {
    this.#turned += 1;
    turned.push([this.#turned, by]);
  };
}

class Accessor {
  #turns = 1;
  get turns(): number {
    return this.#turns;
  }
  set turns(value: number) {
    this.#turns = value;
  }
}

class Accessing extends Accessor {
  turn(by: unknown): void {
    turned.push([this.turns, by]);
  }
}

it.each([
  ["inherited method", Inheriting, true],
  ["method written as an arrow field", Fields, 1],
  ["inherited setter", Accessing, 5],
])("checks a web class's %s", (_, Web, seen) => {
  turned.length = 0;
  const base = Object.getOwnPropertyDescriptors(Base.prototype);
  const { descriptor, classes } = compile("scale.native.ts", false);
  Reflect.apply(defineWebModule, null, [
    "Scale",
    { web: { default: {}, Dial: Web } },
    descriptor,
  ]);
  const Dial = classes.Dial as Loaded["Dial"];
  const dial = new Dial(1);
  const other = new Dial(1);
  expect(dial).toBeInstanceOf(Web);
  expect
    .soft(() => dial.turn(NaN))
    .toThrow(
      typeError(
        "Scale.Dial.turn: argument 1 (by) must be a 32-bit integer, got NaN",
      ),
    );
  expect
    .soft(() => {
      dial.turns = 1.5;
    })
    .toThrow(typeError("Scale.Dial.turns must be a 32-bit integer, got 1.5"));
  expect(dial.turns).toBe(1);
  dial.turns = 5;
  expect([dial.turns, other.turns]).toEqual([5, 1]);
  dial.turn(2);
  expect(turned).toEqual([[seen, 2]]);
  expect(Object.getOwnPropertyDescriptors(Base.prototype)).toEqual(base);
});

function meters(): {
  mount: (
    element: Element,
    props: object,
  ) => { update: (props: object) => void } | null;
  app: ReturnType<typeof launch>;
  elements: [HTMLElement, HTMLElement, HTMLElement];
} {
  const { descriptor } = compileText(
    "inline.native.ts",
    `import type { Int } from "@nativium/core/native";\nimport { defineView } from "@nativium/core/native";\nexport interface Meter { props: { count: Int; label: string; legend: HTMLElement | null }; events: {}; methods: {} }\nexport default defineView<Meter>("Meter", {});`,
    false,
  );
  const app = launch(() => {});
  started.push(app);
  const meter = Reflect.apply(defineView, null, [
    "Meter",
    {},
    descriptor,
  ]) as Pick<ReturnType<typeof meters>, "mount">;
  const elements = ["div", "p", "p"].map((name) => {
    const element = document.createElement(name);
    document.body.append(element);
    return element;
  }) as [HTMLElement, HTMLElement, HTMLElement];
  return { mount: meter.mount, app, elements };
}

it("leaves no mark on an element whose native view refuses its props", () => {
  const { mount, elements } = meters();
  const [host, first] = elements;
  expect(() => mount(host, { count: NaN, label: "a", legend: first })).toThrow(
    "count must be a 32-bit integer, got NaN",
  );
  expect(host.hasAttribute(VIEW_ATTRIBUTE)).toBe(false);
  expect(first.hasAttribute(SURFACE_ATTRIBUTE)).toBe(false);
});

it("sends a native view every prop that changed since the last update that succeeded", () => {
  const { mount, app, elements } = meters();
  const [host, first, second] = elements;
  const view = mount(host, { count: 1, label: "a", legend: first });
  expect(() =>
    view?.update({ count: NaN, label: "b", legend: second }),
  ).toThrow("count must be a 32-bit integer, got NaN");
  expect
    .soft(
      [first, second].map((element) => element.hasAttribute(SURFACE_ATTRIBUTE)),
    )
    .toEqual([true, false]);
  app.natives.log.length = 0;
  view?.update({ count: 1, label: "b", legend: second });
  expect(app.natives.log).toEqual([
    {
      name: "nativium-repo/Meter",
      method: "update",
      args: [0b110, { count: 1, label: "b", legend: second }],
    },
  ]);
  expect(
    [first, second].map((element) => element.hasAttribute(SURFACE_ATTRIBUTE)),
  ).toEqual([false, true]);
});
