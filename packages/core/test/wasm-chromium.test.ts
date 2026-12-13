import { render } from "@nativium/svelte/headless";
import vm from "node:vm";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import wabtInit from "wabt";
import Counter from "./fixtures/Counter.svelte";

type Scenario = (modules: Record<string, Array<number>>) => Promise<unknown>;

const wabt = await wabtInit();
const MODULES: Record<string, string> = {
  add: `(module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))`,
  full: `(module
    (import "env" "log" (func $log (param i32)))
    (import "env" "g" (global $g i32))
    (import "env" "twice" (func $twice (param i64) (result i64)))
    (memory (export "mem") 1 4)
    (table (export "tab") 2 funcref)
    (global (export "counter") (mut i32) (i32.const 7))
    (global (export "fixed") f64 (f64.const 1.5))
    (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add)
    (func (export "big") (param i64) (result i64) local.get 0 call $twice)
    (func (export "callLog") (param i32) local.get 0 global.get $g i32.add call $log)
    (func $trap (export "trap") unreachable)
    (func (export "divide") (param i32 i32) (result i32) local.get 0 local.get 1 i32.div_s)
    (func (export "load") (param i32) (result i32) local.get 0 i32.load)
    (func (export "store") (param i32 i32) local.get 0 local.get 1 i32.store)
    (func (export "grow") (param i32) (result i32) local.get 0 memory.grow)
    (func (export "pair") (param f32 f64) (result f64 f32) local.get 1 local.get 0)
    (func $recurse (export "recurse") (param i32) (result i32) local.get 0 call $recurse)
    (func (export "identity") (param externref) (result externref) local.get 0)
    (elem (i32.const 1) func $trap)
    (@custom "meta" "hello")
  )`,
  reexport: `(module
    (import "env" "mem" (memory 1))
    (import "env" "tab" (table 2 funcref))
    (import "env" "glob" (global (mut i32)))
    (import "env" "add" (func (param i32 i32) (result i32)))
    (export "mem" (memory 0))
    (export "tab" (table 0))
    (export "glob" (global 0))
    (export "add" (func 0))
  )`,
};
const modules = Object.fromEntries(
  Object.entries(MODULES).map(([name, text]) => [
    name,
    [
      ...wabt.parseWat(`${name}.wat`, text, { annotations: true }).toBinary({})
        .buffer,
    ],
  ]),
);

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.route("http://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
  }),
);
await page.goto("http://localhost/");

afterAll(async () => {
  await browser.close();
});

async function compare(scenario: Scenario): Promise<void> {
  const expected = await page.evaluate(scenario, modules);
  const app = render(Counter);
  try {
    const source = vm.runInNewContext("Function.prototype.toString") as (
      this: unknown,
    ) => string;
    expect(source.call(WebAssembly.Module)).not.toContain("[native code]");
    expect(await scenario(modules)).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

it("validates, compiles, and instantiates a module like Chromium", async () => {
  await compare(async ({ add }) => {
    const bytes = new Uint8Array(add ?? []);
    const module = new WebAssembly.Module(bytes);
    const instance = new WebAssembly.Instance(module);
    const exports = instance.exports as Record<
      string,
      (...args: Array<number>) => number
    >;
    const sum = exports.add;
    const result = await WebAssembly.instantiate(bytes);
    return {
      valid: WebAssembly.validate(bytes),
      invalid: WebAssembly.validate(
        new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 99]),
      ),
      imports: WebAssembly.Module.imports(module),
      exports: WebAssembly.Module.exports(module),
      keys: Object.keys(exports),
      frozen: Object.isFrozen(exports),
      prototype: Object.getPrototypeOf(exports) as unknown,
      sum: sum?.(2, 3),
      wrapped: sum?.(0x7f_ff_ff_ff, 1),
      name: sum?.name,
      length: sum?.length,
      source: String(sum),
      tags: [module, instance].map((value) =>
        Object.prototype.toString.call(value),
      ),
      constructors: [WebAssembly.Module, WebAssembly.Instance].map(String),
      namespace: Object.prototype.toString.call(WebAssembly),
      async: [
        result.module instanceof WebAssembly.Module,
        result.instance instanceof WebAssembly.Instance,
      ],
      compiled:
        (await WebAssembly.compile(bytes)) instanceof WebAssembly.Module,
    };
  });
});

it("calls imports, traps, and moves values across the boundary like Chromium", async () => {
  await compare(async ({ full }) => {
    const bytes = new Uint8Array(full ?? []);
    const logged: Array<unknown> = [];
    const imports = {
      env: {
        log: (value: number) => logged.push(value),
        g: 100,
        twice: (value: bigint) => value * 2n,
      },
    };
    const { instance, module } = await WebAssembly.instantiate(bytes, imports);
    const exports = instance.exports as Record<
      string,
      (...args: Array<unknown>) => unknown
    >;
    const settle = (run: () => unknown): Array<unknown> => {
      try {
        return ["ok", run()];
      } catch (error) {
        return error instanceof Error
          ? [
              error.constructor.name,
              error.message,
              error instanceof WebAssembly.RuntimeError,
            ]
          : ["thrown", error];
      }
    };
    exports.callLog?.(5);
    const marker = { marker: true };
    return {
      logged,
      big: exports.big?.(21n),
      bigFromNumber: settle(() => exports.big?.(21)),
      pair: exports.pair?.(1.5, 2.25),
      identity: exports.identity?.(marker) === marker,
      nullRef: exports.identity?.(null),
      undefinedRef: exports.identity?.(undefined),
      trap: settle(() => exports.trap?.()),
      divide: settle(() => exports.divide?.(1, 0)),
      overflow: settle(() => exports.divide?.(-2_147_483_648, -1)),
      bounds: settle(() => exports.load?.(70_000)),
      recursion: settle(() => exports.recurse?.(1)),
      thrown: settle(() =>
        (
          new WebAssembly.Instance(module, {
            env: {
              ...imports.env,
              log: () => {
                throw new Error("from JS");
              },
            },
          }).exports.callLog as (value: number) => void
        )(1),
      ),
      sections: WebAssembly.Module.customSections(module, "meta").map(
        (section) => [...new Uint8Array(section)],
      ),
      missing: WebAssembly.Module.customSections(module, "none").length,
      kinds: WebAssembly.Module.imports(module),
    };
  });
});

it("shares memory, globals, and tables with JavaScript like Chromium", async () => {
  await compare(async ({ full }) => {
    const bytes = new Uint8Array(full ?? []);
    const { instance } = await WebAssembly.instantiate(bytes, {
      env: { log: () => {}, g: 1, twice: (value: bigint) => value },
    });
    const exports = instance.exports as Record<string, unknown>;
    const call = (name: string, ...args: Array<unknown>): unknown =>
      (exports[name] as (...values: Array<unknown>) => unknown)(...args);
    const memory = exports.mem as WebAssembly.Memory;
    const buffer = memory.buffer;
    call("store", 0, 0x01_02_03_04);
    const before = [...new Uint8Array(buffer, 0, 4)];
    const grownFromWasm = call("grow", 1);
    const detachedFromWasm = buffer.byteLength;
    const grownFromJS = memory.grow(1);
    const counter = exports.counter as WebAssembly.Global;
    const fixed = exports.fixed as WebAssembly.Global;
    counter.value = 9;
    const table = exports.tab as WebAssembly.Table;
    const own = new WebAssembly.Memory({ initial: 1, maximum: 2 });
    const settle = (run: () => unknown): Array<unknown> => {
      try {
        return ["ok", run()];
      } catch (error) {
        return error instanceof Error
          ? [error.constructor.name, error.message]
          : ["thrown"];
      }
    };
    return {
      before,
      grownFromWasm,
      detachedFromWasm,
      grownFromJS,
      size: memory.buffer.byteLength,
      sameBuffer: [memory.buffer].includes(memory.buffer),
      zeroGrow: [memory.buffer.byteLength, memory.grow(0), buffer.byteLength],
      counter: [counter.value, counter.valueOf()],
      fixed: [fixed.value, settle(() => (fixed.value = 2))],
      table: [
        table.length,
        table.get(0) as unknown,
        (table.get(1) as { name: string } | null)?.name,
        table.get(1) === exports.trap,
        settle(() => table.get(5) as unknown),
      ],
      tableSet: settle(() => table.set(0, () => 1)),
      own: [
        own.buffer.byteLength,
        own.grow(1),
        own.buffer.byteLength,
        settle(() => own.grow(1)),
      ],
      global: [
        new WebAssembly.Global({ value: "i64", mutable: true }, 5n).value,
        new WebAssembly.Global({ value: "f32" }, 1.1).value,
      ],
      table2: new WebAssembly.Table(
        { element: "externref", initial: 2 },
        "x",
      ).get(1) as unknown,
    };
  });
});

it("reports errors with Chromium's messages", async () => {
  await compare(async () => {
    const settle = async (run: () => unknown): Promise<Array<unknown>> => {
      try {
        await run();
        return ["ok"];
      } catch (error) {
        return error instanceof Error
          ? [error.constructor.name, error.message]
          : ["thrown"];
      }
    };
    const W = WebAssembly as unknown as Record<
      string,
      (...args: Array<unknown>) => unknown
    >;
    const construct =
      (name: string, ...args: Array<unknown>) =>
      () =>
        Reflect.construct(
          W[name] as unknown as new (...values: Array<unknown>) => object,
          args,
        );
    return Promise.all([
      settle(() => Reflect.apply(WebAssembly.Module, undefined, []) as unknown),
      settle(construct("Module", 1)),
      settle(construct("Module", new Uint8Array([1, 2, 3, 4]))),
      settle(construct("Module", new Uint8Array([0, 97, 115]))),
      settle(
        construct("Module", new Uint8Array([0, 97, 115, 109, 2, 0, 0, 0])),
      ),
      settle(construct("Module", new Uint8Array([]))),
      settle(construct("Instance", 1)),
      settle(() => W.validate?.()),
      settle(construct("Memory")),
      settle(construct("Memory", {})),
      settle(construct("Memory", { initial: 70_000 })),
      settle(construct("Memory", { initial: 2, maximum: 1 })),
      settle(construct("Global")),
      settle(construct("Global", { value: "x" })),
      settle(construct("Global", { value: "v128" })),
      settle(construct("Table")),
      settle(construct("Table", { element: "i32", initial: 1 })),
      settle(() => W.compile?.(1)),
      settle(() => W.compile?.(new Uint8Array([1, 2, 3, 4]))),
      settle(() => W.instantiate?.(new Uint8Array([1, 2, 3, 4]))),
      settle(() => Reflect.get(WebAssembly.Instance.prototype, "exports")),
      settle(() => Reflect.get(WebAssembly.Memory.prototype, "buffer")),
      settle(() => WebAssembly.Module.imports({})),
    ]);
  });
});

it("exposes the interfaces like Chromium", async () => {
  await compare(async () => {
    const pending = new Set(["toFixedLengthBuffer", "toResizableBuffer"]);
    const describe = (value: object): unknown =>
      Object.getOwnPropertyNames(value)
        .filter((key) => !pending.has(key))
        .toSorted()
        .map((key) => {
          const descriptor = Object.getOwnPropertyDescriptor(value, key);
          return [
            key,
            descriptor?.enumerable,
            descriptor?.writable,
            typeof descriptor?.get,
            typeof descriptor?.set,
          ];
        });
    const names = [
      "Module",
      "Instance",
      "Memory",
      "Table",
      "Global",
      "CompileError",
      "LinkError",
      "RuntimeError",
    ];
    const W = WebAssembly as unknown as Record<
      string,
      { prototype: object; length: number; name: string }
    >;
    return {
      interfaces: names.map((name) => {
        const type = W[name];
        if (type == null) return [name, null];
        return [
          name,
          type.length,
          type.name,
          String(type),
          describe(type),
          describe(type.prototype),
          Object.prototype.toString.call(type.prototype),
          Object.getPrototypeOf(type) === Function.prototype,
        ];
      }),
      methods: ["validate", "compile", "instantiate"].map((name) => {
        const method = Reflect.get(WebAssembly, name) as (
          ...args: Array<unknown>
        ) => unknown;
        return [name, method.length, method.name, String(method)];
      }),
      errors: [
        new WebAssembly.CompileError("x"),
        new WebAssembly.LinkError("y"),
      ].map((error) => [
        error.name,
        error.message,
        error instanceof Error,
        Object.prototype.toString.call(error),
        String(error),
      ]),
      callable: Reflect.get(
        Reflect.apply(WebAssembly.RuntimeError, undefined, ["z"]),
        "message",
      ),
    };
  });
});

it("keeps the identity of shared memories, tables, and globals like Chromium", async () => {
  await compare(async ({ full, reexport }) => {
    const { instance } = await WebAssembly.instantiate(
      new Uint8Array(full ?? []),
      { env: { log: () => {}, g: 1, twice: (value: bigint) => value } },
    );
    const exports = instance.exports as Record<
      "add" | "big" | "callLog" | "counter" | "mem" | "tab" | "trap",
      WebAssembly.ImportValue
    >;
    const memory = new WebAssembly.Memory({ initial: 1 });
    const glob = new WebAssembly.Global({ value: "i32", mutable: true }, 3);
    const first = new WebAssembly.Instance(
      new WebAssembly.Module(new Uint8Array(reexport ?? [])),
      { env: { mem: memory, tab: exports.tab, glob, add: exports.add } },
    ).exports as Record<
      "add" | "glob" | "mem" | "tab",
      WebAssembly.ImportValue
    >;
    const second = new WebAssembly.Instance(
      new WebAssembly.Module(new Uint8Array(reexport ?? [])),
      {
        env: {
          mem: exports.mem,
          tab: exports.tab,
          glob: exports.counter,
          add: first.add,
        },
      },
    ).exports as Record<
      "add" | "glob" | "mem" | "tab",
      WebAssembly.ImportValue
    >;
    const settle = (run: () => unknown): Array<unknown> => {
      try {
        return ["ok", run()];
      } catch (error) {
        return error instanceof Error
          ? [error.constructor.name, error.message]
          : ["thrown"];
      }
    };
    return {
      buffer: [memory.buffer].includes(memory.buffer),
      memory: [first.mem === memory, second.mem === exports.mem],
      table: [first.tab === exports.tab, second.tab === exports.tab],
      global: [first.glob === glob, second.glob === exports.counter],
      add: [first.add === exports.add, second.add === exports.add],
      tableEntry: (exports.tab as WebAssembly.Table).get(1) === exports.trap,
      mismatch: settle(
        () =>
          new WebAssembly.Instance(
            new WebAssembly.Module(new Uint8Array(reexport ?? [])),
            {
              env: {
                mem: memory,
                tab: exports.tab,
                glob,
                add: exports.callLog,
              },
            },
          ),
      ),
    };
  });
});
