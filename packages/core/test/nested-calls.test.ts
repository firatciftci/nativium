import { readFileSync } from "node:fs";
import path from "node:path";
import { runInThisContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Descriptor } from "#native/types";
import { connection } from "#connection";
import { descriptor } from "#native/generate-js";
import { defineModule } from "#native/module";
import { parseSpec } from "#native/spec";
import { Reader, Writer } from "#native/wire";

type Size = { note: string; width: number; ratio: number };

type Scale = {
  readonly tags: Array<number>;
  list: () => Array<number>;
  resize: (name: string, size: Size) => void;
  all: (values: Array<number>) => void;
  each: (step: () => number) => void;
  on: (type: "asked", listener: () => number) => () => void;
};

type Page = {
  scale: Scale;
  calls: Array<unknown>;
  invoke: () => unknown;
  ask: () => unknown;
};

const file = path.join(
  import.meta.dirname,
  "fixtures",
  "specs",
  "scale.native.ts",
);

function open(isWorker: boolean): Page {
  const source = readFileSync(file, "utf8")
    .replace("  width:", "  note: string;\n  width:")
    .replace(
      "  asked:",
      "  readonly tags: Array<Int>;\n  list(): Array<Int>;\n  asked:",
    );
  const spec = parseSpec(file, source);
  if (spec == null) throw new Error("no spec");
  const { prelude, value } = descriptor(spec, false);
  const made = runInThisContext(
    `(() => {\nvar Dial;\n${prelude}\nreturn ${value};\n})()`,
  ) as Descriptor;
  const calls: Array<unknown> = [];
  let scratch = new ArrayBuffer(0);
  let callback = 0;
  const host: Record<string, unknown> = {
    platform: "ios",
    ...(isWorker && { worker: {} }),
    nativeModule: () => 0,
    nativeScratch: (size: number) => {
      scratch = new ArrayBuffer(size);
      return scratch;
    },
    nativeObserve: () => {},
    nativeControl: () => 0,
    nativeCall: (id: number, first: number) => {
      const reader = new Reader(scratch);
      const name = made.slots[id]?.name;
      switch (name) {
        case "resize": {
          calls.push([
            reader.str(),
            reader.i32(),
            reader.f64(),
            reader.opt((each) => each.u8(), undefined),
          ]);
          return null;
        }
        case "all": {
          calls.push(reader.arr((each) => each.i32()));
          return null;
        }
        case "each": {
          callback = first;
          return null;
        }
        case "tags":
        case "list": {
          const writer = new Writer(scratch, (size) => new ArrayBuffer(size));
          writer.arr([11, 12, 13], (each, value) => each.i32(value));
          return writer.offset;
        }
        default: {
          return null;
        }
      }
    },
  };
  vi.stubGlobal("__nativium", host);
  const scale = Reflect.apply(defineModule, null, [
    "Scale",
    {},
    { ...made, workers: true, define: () => {} },
  ]) as Scale;
  return {
    scale,
    calls,
    invoke: () => {
      const run = host.nativeInvoke as (id: number, data: null) => number;
      const reader = new Reader(scratch, run(callback, null));
      return reader.u8() === 0 ? reader.i32() : [reader.str(), reader.str()];
    },
    ask: () => {
      const emit = host.nativeEmit as (id: number, data: null) => number;
      const slot = made.slots.findIndex((each) => each.name === "asked");
      return new Reader(scratch, emit(slot, null)).i32();
    },
  };
}

const settle = connection.settle;

afterEach(() => {
  connection.settle = settle;
  vi.unstubAllGlobals();
});

describe.each([
  ["a page", false],
  ["a worker", true],
])("in %s", (_, isWorker) => {
  it("keeps a call's arguments when reading one of them makes another call", () => {
    const { scale, calls } = open(isWorker);
    const inner = Array.from({ length: 200 }, (__, index) => index);
    scale.resize("size", {
      note: "outer",
      get width() {
        scale.all([7, 8]);
        scale.resize("size", {
          note: "inner",
          get width() {
            scale.all(inner);
            return 1;
          },
          ratio: 2,
        });
        return 3;
      },
      ratio: 4,
    });
    scale.resize("size", { note: "next", width: 5, ratio: 6 });
    expect(calls).toEqual([
      [7, 8],
      inner,
      ["inner", 1, 2, undefined],
      ["outer", 3, 4, undefined],
      ["next", 5, 6, undefined],
    ]);
  });

  it("keeps the arguments of a call that outgrows the buffer after another call", () => {
    const { scale, calls } = open(isWorker);
    const name = "n".repeat(100);
    scale.resize("size", {
      note: name,
      get width() {
        scale.all([1]);
        return 2;
      },
      get ratio() {
        scale.resize("size", { note: "m".repeat(500), width: 3, ratio: 4 });
        return 5;
      },
    });
    scale.all([6]);
    expect(calls).toEqual([
      [1],
      ["m".repeat(500), 3, 4, undefined],
      [name, 2, 5, undefined],
      [6],
    ]);
  });

  it("keeps a call's arguments when reading one of them reads an array from native code", () => {
    const { scale, calls } = open(isWorker);
    const read: Array<unknown> = [];
    const name = "n".repeat(100);
    for (const outer of ["outer", name])
      scale.resize("size", {
        note: outer,
        get width() {
          read.push(scale.list(), scale.tags);
          scale.all([1]);
          return 2;
        },
        get ratio() {
          read.push(scale.tags, scale.list());
          return 5;
        },
      });
    expect(calls).toEqual([
      [1],
      ["outer", 2, 5, undefined],
      [1],
      [name, 2, 5, undefined],
    ]);
    expect(read).toEqual(Array.from({ length: 8 }, () => [11, 12, 13]));
  });

  it("answers native code with a callback's result when the page's updates after it make a call", () => {
    const { scale, invoke } = open(isWorker);
    scale.each(() => 5);
    connection.settle = () => scale.all([9, 9, 9]);
    expect(invoke()).toBe(5);
  });

  it("answers native code with a listener's result when the page's updates after it make a call", () => {
    const { scale, ask } = open(isWorker);
    scale.on("asked", () => 5);
    connection.settle = () => scale.all([9, 9, 9]);
    expect(ask()).toBe(5);
  });
});
