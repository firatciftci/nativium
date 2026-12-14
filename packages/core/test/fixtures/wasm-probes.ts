import wabtInit from "wabt";
import { atomicsProbe } from "./wasm-packages/atomics.ts";

export type Modules = Record<string, Array<number>>;
export type Scenario = (modules: Modules) => Promise<unknown>;
export type Entry = { title: string; run: Scenario; isolation: Array<boolean> };

const MODULES: Record<string, string> = {
  add: `(module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))`,
  atomics: `(module
    (import "env" "memory" (memory 1 1 shared))
    (func (export "wait") (param i32 i32 i64) (result i32)
      local.get 0 local.get 1 local.get 2 memory.atomic.wait32)
    (func (export "wait64") (param i32 i64 i64) (result i32)
      local.get 0 local.get 1 local.get 2 memory.atomic.wait64)
    (func (export "notify") (param i32 i32) (result i32)
      local.get 0 local.get 1 memory.atomic.notify)
  )`,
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
  exceptions: `(module
    (import "env" "tag" (tag $imported (param i32)))
    (import "env" "js" (tag $js (param externref)))
    (import "env" "call" (func $call))
    (tag $own (export "own") (param i32 f64))
    (func (export "throwOwn") (param i32) local.get 0 f64.const 2.5 throw $own)
    (func (export "throwImported") (param i32) local.get 0 throw $imported)
    (func (export "catchJS") (result externref)
      (block $h (result externref) (try_table (catch $js $h) call $call) ref.null extern))
    (func (export "catchAll") (result i32)
      (block $h (try_table (catch_all $h) call $call) i32.const 0 return) i32.const 1)
    (func (export "passThrough") call $call)
    (func (export "trap") unreachable)
  )`,
  legacy: `(module
    (import "env" "call" (func $call))
    (tag $e (export "e") (param i32))
    (func $thrower (param i32) local.get 0 throw $e)
    (func (export "caught") (param i32) (result i32)
      try (result i32)
        local.get 0
        call $thrower
        i32.const 0
      catch $e
        i32.const 1
        i32.add
      end)
    (func (export "delegated") (result i32)
      try (result i32)
        block
          try
            i32.const 5
            call $thrower
          delegate 1
        end
        i32.const 0
      catch $e
      end)
    (func (export "outward")
      try
        i32.const 9
        call $thrower
      delegate 0)
    (func (export "rethrown") (result i32)
      try (result i32)
        try
          i32.const 7
          call $thrower
        catch_all
          try
            call $call
          catch_all
          end
          rethrow 0
        end
        i32.const 0
      catch $e
      end)
    (func (export "js") (result i32)
      try (result i32)
        call $call
        i32.const 0
      catch_all
        i32.const 1
      end)
    (func (export "jsRethrown")
      try
        call $call
      catch_all
        rethrow 0
      end)
    (func (export "params") (param i32) (result i32)
      local.get 0
      try (param i32) (result i32)
        call $thrower
        i32.const 0
      catch $e
        i32.const 100
        i32.add
      catch_all
        i32.const -1
      end)
    (func (export "branch") (param i32) (result i32)
      block $out (result i32)
        try (result i32)
          i32.const 3
          local.get 0
          br_if $out
          drop
          i32.const 4
          call $thrower
          i32.const 0
        catch $e
          i32.const 2
          br $out
        end
      end)
  )`,
  jspi: `(module
    (import "env" "next" (func $next (param i32) (result i32)))
    (import "env" "plain" (func $plain (result i32)))
    (import "env" "outer" (func $outer (param i32) (result i32)))
    (global $g (export "g") (mut i32) (i32.const 0))
    (func (export "loop") (param i32) (result i32)
      (local $i i32)
      block $done
        loop $again
          local.get $i
          local.get 0
          i32.ge_s
          br_if $done
          global.get $g
          local.get $i
          call $next
          i32.add
          global.set $g
          local.get $i
          i32.const 1
          i32.add
          local.set $i
          br $again
        end
      end
      global.get $g)
    (func (export "inner") (param i32) (result i32)
      local.get 0
      call $next
      i32.const 1000
      i32.add)
    (func (export "top") (param i32) (result i32)
      local.get 0
      call $outer
      i32.const 1
      i32.add)
    (func (export "reenter") (result i32) call $plain)
  )`,
  owner: `(module
    (import "env" "fail" (func $fail))
    (table $t (export "t") 2 funcref)
    (func $f (export "f") (param i32) (result i32) local.get 0 i32.const 10 i32.mul)
    (func (export "boom") call $fail)
    (tag $e (export "e") (param i32))
    (func (export "raise") i32.const 7 throw $e)
    (func (export "callAt") (param i32 i32) (result i32)
      local.get 1
      local.get 0
      call_indirect $t (param i32) (result i32))
    (elem (table $t) (i32.const 1) func $f)
  )`,
  borrower: `(module
    (import "env" "table" (table $t 2 funcref))
    (import "env" "boom" (func $boom))
    (import "env" "raise" (func $raise))
    (func (export "callAt") (param i32 i32) (result i32)
      local.get 1
      local.get 0
      call_indirect $t (param i32) (result i32))
    (func (export "isNull") (param i32) (result i32)
      local.get 0
      table.get $t
      ref.is_null)
    (func (export "boom") call $boom)
    (func (export "raise") call $raise)
    (func (export "caught") (result i32)
      (block $h
        (try_table (catch_all $h) call $raise)
        (return (i32.const 0)))
      i32.const 1)
    (func (export "rethrown")
      (block $h (result exnref)
        (try_table (catch_all_ref $h) call $raise)
        return)
      throw_ref)
  )`,
};
export async function assemble(): Promise<Modules> {
  const wabt = await wabtInit();
  return Object.fromEntries(
    Object.entries(MODULES).map(([name, text]) => [
      name,
      [
        ...wabt
          .parseWat(`${name}.wat`, text, {
            annotations: true,
            exceptions: true,
            threads: true,
          })
          .toBinary({}).buffer,
      ],
    ]),
  );
}

export const SCENARIOS: Record<string, Entry> = {
  validate: {
    title: "validates, compiles, and instantiates a module like Chromium",
    isolation: [false],
    run: async ({ add }) => {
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
    },
  },
  imports: {
    title:
      "calls imports, traps, and moves values across the boundary like Chromium",
    isolation: [false],
    run: async ({ full }) => {
      const bytes = new Uint8Array(full ?? []);
      const logged: Array<unknown> = [];
      const imports = {
        env: {
          log: (value: number) => logged.push(value),
          g: 100,
          twice: (value: bigint) => value * 2n,
        },
      };
      const { instance, module } = await WebAssembly.instantiate(
        bytes,
        imports,
      );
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
        replacement: ["a\u{FFFD}b", "a\u{DC01}b", "a\u{1F600}b"].map(
          (name) =>
            WebAssembly.Module.customSections(
              new WebAssembly.Module(
                new Uint8Array([
                  0, 97, 115, 109, 1, 0, 0, 0, 0, 8, 5, 97, 239, 191, 189, 98,
                  1, 2,
                ]),
              ),
              name,
            ).length,
        ),
        kinds: WebAssembly.Module.imports(module),
      };
    },
  },
  memory: {
    title: "shares memory, globals, and tables with JavaScript like Chromium",
    isolation: [false],
    run: async ({ full }) => {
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
    },
  },
  errors: {
    title: "reports errors with Chromium's messages",
    isolation: [false],
    run: async () => {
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
      const large = new Uint8Array(8 * 1024 * 1024 + 1);
      const sectionSize = large.length - 13;
      large.set([0, 97, 115, 109, 1, 0, 0, 0, 0]);
      large.set(
        [0, 1, 2, 3].map(
          (index) =>
            ((sectionSize >>> (7 * index)) & 127) | (index < 3 ? 128 : 0),
        ),
        9,
      );
      large.set([1, 120], 13);
      const compiled = await WebAssembly.compile(large);
      return Promise.all([
        settle(construct("Module", large)),
        settle(construct("Instance", compiled)),
        settle(
          () => Reflect.apply(WebAssembly.Module, undefined, []) as unknown,
        ),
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
        settle(construct("Memory", { minimum: 1 })),
        settle(construct("Table", { element: "anyfunc", minimum: 1 })),
        settle(construct("Memory", { initial: 2 ** 32 })),
        settle(construct("Global", { value: "i64" }, 1)),
        settle(() => W.validate?.(ArrayBuffer.prototype)),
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
    },
  },
  interfaces: {
    title: "exposes the interfaces like Chromium",
    isolation: [false],
    run: async () => {
      const pending = new Set(["promising", "Suspending", "SuspendError"]);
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
        "Tag",
        "Exception",
        "CompileError",
        "LinkError",
        "RuntimeError",
      ];
      const descriptor = Object.getOwnPropertyDescriptor(
        globalThis,
        "WebAssembly",
      );
      const W = WebAssembly as unknown as Record<
        string,
        { prototype: object; length: number; name: string }
      >;
      return {
        global: [
          descriptor?.value === WebAssembly,
          descriptor?.writable,
          descriptor?.enumerable,
          descriptor?.configurable,
          Object.prototype.toString.call(WebAssembly),
          Object.getPrototypeOf(WebAssembly) === Object.prototype,
        ],
        namespace: describe(WebAssembly),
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
    },
  },
  identity: {
    title:
      "keeps the identity of shared memories, tables, and globals like Chromium",
    isolation: [false],
    run: async ({ full, reexport }) => {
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
    },
  },
  exceptions: {
    title: "throws and catches exceptions across the boundary like Chromium",
    isolation: [false],
    run: async ({ exceptions }) => {
      const bytes = new Uint8Array(exceptions ?? []);
      const settle = (run: () => unknown): Array<unknown> => {
        try {
          return ["ok", run()];
        } catch (error) {
          return [
            (error as { constructor: { name: string } }).constructor.name,
            (error as { message?: string }).message,
          ];
        }
      };
      const Tag = WebAssembly.Tag;
      const Exception = WebAssembly.Exception;
      const method = (name: string): ((...args: Array<unknown>) => unknown) =>
        Reflect.get(Exception.prototype, name) as (
          ...args: Array<unknown>
        ) => unknown;
      const make = (...args: Array<unknown>): unknown =>
        Reflect.construct(Exception, args);
      const tag = new Tag({ parameters: ["i32", "f64"] });
      const imported = new Tag({ parameters: ["i32"] });
      const imports = (env: Record<string, unknown>): WebAssembly.Imports =>
        ({ env }) as unknown as WebAssembly.Imports;
      let behavior = (): void => {};
      const { instance } = await WebAssembly.instantiate(
        bytes,
        imports({
          tag: imported,
          js: WebAssembly.JSTag,
          call: () => {
            behavior();
          },
        }),
      );
      const exports = instance.exports as Record<string, unknown>;
      const call = (name: string, ...args: Array<unknown>): unknown =>
        (exports[name] as (...values: Array<unknown>) => unknown)(...args);
      const caught = (run: () => unknown): unknown => {
        try {
          run();
          return "none";
        } catch (error) {
          return error;
        }
      };
      const exception = new Exception(tag, [7, 1.5]);
      const own = exports.own as WebAssembly.Tag;
      const thrownOwn = caught(() =>
        call("throwOwn", 3),
      ) as WebAssembly.Exception;
      const thrownImported = caught(() =>
        call("throwImported", 4),
      ) as WebAssembly.Exception;
      const marker = { marker: true };
      behavior = () => {
        throw marker;
      };
      const js = [
        call("catchJS") === marker,
        call("catchAll"),
        caught(() => call("passThrough")) === marker,
      ];
      const fromJS = new Exception(imported, [9]);
      behavior = () => {
        throw fromJS;
      };
      const wasm = [
        caught(() => call("passThrough")) === fromJS,
        caught(() => call("catchJS")) === fromJS,
        call("catchAll"),
      ];
      const five: unknown = 5;
      behavior = () => {
        throw five;
      };
      const number = call("catchJS");
      const trap = caught(() => call("trap"));
      behavior = () => {
        throw trap;
      };
      const isUncatchable = caught(() => call("catchAll")) === trap;
      const traced = new Exception(tag, [1, 2], { traceStack: true });
      return {
        args: [exception.getArg(tag, 0), exception.getArg(tag, 1)],
        is: [
          exception.is(tag),
          exception.is(new Tag({ parameters: ["i32", "f64"] })),
        ],
        own: Object.getOwnPropertyNames(exception),
        string: String(exception),
        stack: exception.stack,
        error: exception instanceof Error,
        traced: [Object.getOwnPropertyNames(traced), typeof traced.stack],
        ownTag: [Object.prototype.toString.call(own), own instanceof Tag],
        thrownOwn: [
          thrownOwn instanceof Exception,
          thrownOwn.is(own),
          thrownOwn.getArg(own, 0),
          thrownOwn.getArg(own, 1),
          Object.getOwnPropertyNames(thrownOwn),
        ],
        thrownImported: [
          thrownImported.is(imported),
          thrownImported.getArg(imported, 0),
        ],
        js,
        wasm,
        number,
        uncatchable: isUncatchable,
        jsTag: [
          Object.prototype.toString.call(WebAssembly.JSTag),
          WebAssembly.JSTag instanceof Tag,
        ],
        errors: [
          settle(() => new Tag(undefined as unknown as WebAssembly.TagType)),
          settle(() => new Tag({} as WebAssembly.TagType)),
          settle(() => new Tag({ parameters: ["x" as WebAssembly.ValueType] })),
          settle(() => Reflect.apply(Tag, undefined, [{ parameters: [] }])),
          settle(() => make()),
          settle(() => make(1)),
          settle(() => make(tag)),
          settle(() => make(tag, [1])),
          settle(() => make(tag, 1)),
          settle(() => make(WebAssembly.JSTag, [1])),
          settle(() => exception.getArg(new Tag({ parameters: [] }), 0)),
          settle(() => exception.getArg(tag, 2)),
          settle(() => Reflect.apply(method("getArg"), exception, [])),
          settle(() => Reflect.apply(method("is"), exception, [])),
          settle(() => Reflect.apply(method("getArg"), {}, [tag, 0])),
          settle(
            () =>
              new WebAssembly.Instance(
                new WebAssembly.Module(bytes),
                imports({ tag, js: WebAssembly.JSTag, call() {} }),
              ),
          ),
          settle(
            () =>
              new WebAssembly.Instance(
                new WebAssembly.Module(bytes),
                imports({ tag: 1, js: WebAssembly.JSTag, call() {} }),
              ),
          ),
        ],
      };
    },
  },
  legacy: {
    title: "runs the legacy exception-handling instructions like Chromium",
    isolation: [false],
    run: async ({ legacy }) => {
      const bytes = new Uint8Array(legacy ?? []);
      const thrown = new Error("from js");
      let isThrowing = true;
      const { instance } = await WebAssembly.instantiate(bytes, {
        env: {
          call: () => {
            if (isThrowing) throw thrown;
          },
        },
      });
      const exports = instance.exports as Record<
        string,
        (...args: Array<number>) => number
      >;
      const call = (name: string, ...args: Array<number>): unknown => {
        try {
          return exports[name]?.(...args);
        } catch (error) {
          if (error === thrown) return "same error";
          return error instanceof WebAssembly.Exception
            ? [
                "exception",
                error.is(instance.exports.e as WebAssembly.Tag),
                error.getArg(instance.exports.e as WebAssembly.Tag, 0),
              ]
            : String(error);
        }
      };
      const results: Record<string, unknown> = {
        validate: WebAssembly.validate(bytes),
        caught: call("caught", 41),
        delegated: call("delegated"),
        outward: call("outward"),
        rethrown: call("rethrown"),
        js: call("js"),
        jsRethrown: call("jsRethrown"),
        params: call("params", 8),
        branchOut: call("branch", 1),
        branchCaught: call("branch", 0),
      };
      isThrowing = false;
      results.quiet = call("js");
      return results;
    },
  },
  jspi: {
    title: "suspends and resumes WebAssembly with JSPI like Chromium",
    isolation: [false],
    run: async ({ jspi }) => {
      type Wrap = (
        value: unknown,
      ) => (...args: Array<number>) => Promise<number>;
      type SuspendingType = new (value: unknown) => WebAssembly.ImportValue;
      const promising = Reflect.get(WebAssembly, "promising") as Wrap;
      const Suspending = Reflect.get(
        WebAssembly,
        "Suspending",
      ) as SuspendingType;
      const rejected = new Error("rejected");
      const order: Array<string> = [];
      const exports: Record<string, unknown> = {};
      const settle = async (run: () => Promise<unknown>): Promise<unknown> => {
        try {
          return await run();
        } catch (error) {
          return error === rejected
            ? "same error"
            : [(error as Error).name, (error as Error).message !== ""];
        }
      };
      const next = new Suspending(async (value: number) => {
        order.push(`next ${value}`);
        if (value < 0) throw rejected;
        await new Promise((resolve) => setTimeout(resolve, 0));
        return value * 2;
      });
      const outer = new Suspending(async (value: number) =>
        promising(exports.inner)(value + 1),
      );
      const plain = (): unknown =>
        (exports.inner as (value: number) => number)(1);
      const { instance } = await WebAssembly.instantiate(
        new Uint8Array(jspi ?? []),
        { env: { next, plain, outer } },
      );
      Object.assign(exports, instance.exports);
      const g = instance.exports.g as WebAssembly.Global;
      const loop = promising(instance.exports.loop);
      const first = loop(3);
      const during = g.value as number;
      order.push("after call");
      const results: Record<string, unknown> = {
        promise: Object.prototype.toString.call(first),
        loop: await first,
        during,
        concurrent: await Promise.all([loop(2), loop(2)]),
        sandwich: await settle(async () => promising(instance.exports.top)(4)),
        rejected: await settle(async () =>
          promising(instance.exports.inner)(-1),
        ),
        unwrapped: await settle(async () =>
          (instance.exports.inner as (value: number) => number)(1),
        ),
        reentered: await settle(async () =>
          promising(instance.exports.reenter)(),
        ),
        notExported: await settle(async () => promising(() => 1)()),
        notFunction: await settle(async () => promising({})()),
        notNew: await settle(async () =>
          (Suspending as unknown as () => object)(),
        ),
        tag: Object.prototype.toString.call(new Suspending(() => 1)),
        lengths: [Suspending.length, promising.length, loop.length],
        errorType: typeof Reflect.get(WebAssembly, "SuspendError"),
        order,
        final: g.value,
      };
      return results;
    },
  },
  realms: {
    title: "shares functions between instances and JS tables like Chromium",
    isolation: [false],
    run: async ({ owner, borrower }) => {
      const failure = new Error("fail");
      const { instance: first } = await WebAssembly.instantiate(
        new Uint8Array(owner ?? []),
        {
          env: {
            fail: () => {
              throw failure;
            },
          },
        },
      );
      const { instance: second } = await WebAssembly.instantiate(
        new Uint8Array(owner ?? []),
        { env: { fail: () => {} } },
      );
      type Exports = Record<string, (...args: Array<number>) => number>;
      const a = first.exports as unknown as Exports;
      const b = second.exports as unknown as Exports;
      const ownTable = first.exports.t as WebAssembly.Table;
      const table = new WebAssembly.Table({ element: "anyfunc", initial: 2 });
      table.set(0, a.f);
      ownTable.set(0, b.f);
      const { instance: third } = await WebAssembly.instantiate(
        new Uint8Array(borrower ?? []),
        {
          env: {
            table,
            boom: first.exports.boom as WebAssembly.ImportValue,
            raise: first.exports.raise as WebAssembly.ImportValue,
          },
        },
      );
      const c = third.exports as unknown as Exports;
      const attempt = (run: () => unknown): unknown => {
        try {
          return run();
        } catch (error) {
          return error === failure ? "same error" : String(error);
        }
      };
      return {
        same: table.get(0) === a.f,
        empty: table.get(1) as unknown,
        ownSame: ownTable.get(0) === b.f,
        ownElement: ownTable.get(1) === a.f,
        throughOwn: a.callAt?.(0, 4),
        throughBorrowed: c.callAt?.(0, 5),
        isNull: [c.isNull?.(0), c.isNull?.(1)],
        nullCall: attempt(() => c.callAt?.(1, 1)),
        thrown: attempt(() => c.boom?.()),
        raised: ["raise", "rethrown"].map((name) => {
          const tag = first.exports.e as WebAssembly.Tag;
          try {
            c[name]?.();
            return "returned";
          } catch (error) {
            return error instanceof WebAssembly.Exception
              ? [error.is(tag), error.getArg(tag, 0) as unknown]
              : String(error);
          }
        }),
        caught: c.caught?.(),
        moved: (() => {
          table.set(1, ownTable.get(1));
          return [table.get(1) === a.f, c.callAt?.(1, 6)];
        })(),
        mismatch: (() => {
          table.set(1, a.boom);
          return attempt(() => c.callAt?.(1, 1));
        })(),
      };
    },
  },
  streaming: {
    title: "compiles and instantiates responses like Chromium",
    isolation: [false],
    run: async ({ add }) => {
      const bytes = new Uint8Array(add ?? []);
      const respond = (
        body: BodyInit | null,
        type = "application/wasm",
        status = 200,
      ): Response =>
        new Response(body, { status, headers: { "content-type": type } });
      const settle = async (run: () => Promise<unknown>): Promise<unknown> => {
        try {
          const value = await run();
          return ["ok", Object.prototype.toString.call(value)];
        } catch (error) {
          return [
            (error as { constructor: { name: string } }).constructor.name,
            (error as { message?: string }).message,
          ];
        }
      };
      const used = respond(bytes);
      await used.arrayBuffer();
      const locked = respond(bytes);
      locked.body?.getReader();
      const { instance } = await WebAssembly.instantiateStreaming(
        Promise.resolve(respond(bytes)),
      );
      const payload = 2 + 256 * 1024;
      const large = new Uint8Array(bytes.length + 4 + payload);
      large.set(bytes);
      large.set(
        [
          0,
          (payload & 127) | 128,
          ((payload >>> 7) & 127) | 128,
          payload >>> 14,
          1,
          120,
        ],
        bytes.length,
      );
      const [largeModule, largeResult, truncated] = await Promise.all([
        WebAssembly.compile(large),
        WebAssembly.instantiate(large),
        settle(async () => WebAssembly.compile(large.subarray(0, -1))),
      ]);
      return {
        large: [
          WebAssembly.Module.customSections(largeModule, "x")[0]?.byteLength,
          (
            largeResult.instance.exports.add as (a: number, b: number) => number
          )(4, 5),
          (truncated as Array<unknown>)[0],
        ],
        sum: (instance.exports.add as (a: number, b: number) => number)(2, 3),
        lengths: [
          WebAssembly.compileStreaming.length,
          WebAssembly.instantiateStreaming.length,
        ],
        results: [
          await settle(async () =>
            WebAssembly.compileStreaming(respond(bytes)),
          ),
          await settle(async () =>
            WebAssembly.compileStreaming(respond(bytes, " APPLICATION/WASM ")),
          ),
          await settle(async () =>
            WebAssembly.compileStreaming(
              respond(bytes, "application/wasm; charset=utf-8"),
            ),
          ),
          await settle(async () =>
            WebAssembly.compileStreaming(respond(bytes, "text/plain")),
          ),
          await settle(async () =>
            WebAssembly.compileStreaming(respond(bytes, "text/plain", 404)),
          ),
          await settle(async () => WebAssembly.compileStreaming(used)),
          await settle(async () => WebAssembly.compileStreaming(locked)),
          await settle(async () => WebAssembly.compileStreaming(respond(null))),
          await settle(async () =>
            WebAssembly.compileStreaming(respond(new Uint8Array([1, 2, 3, 4]))),
          ),
          await settle(async () =>
            WebAssembly.compileStreaming(1 as unknown as Response),
          ),
          await settle(async () =>
            WebAssembly.compileStreaming(Promise.reject(new Error("nope"))),
          ),
          await settle(async () =>
            WebAssembly.compileStreaming({
              then(resolve: (value: Response) => void) {
                resolve(respond(bytes));
              },
            } as unknown as Response),
          ),
          await settle(async () =>
            WebAssembly.instantiateStreaming(
              respond(bytes),
              1 as unknown as WebAssembly.Imports,
            ),
          ),
          await settle(async () =>
            WebAssembly.instantiateStreaming(
              respond(new Uint8Array([1, 2, 3, 4])),
            ),
          ),
        ],
      };
    },
  },
  resizable: {
    title: "turns memory buffers resizable and back like Chromium",
    isolation: [false],
    run: async () => {
      const settle = (run: () => unknown): unknown => {
        try {
          return ["ok", run()];
        } catch (error) {
          return error instanceof Error
            ? [error.constructor.name, error.message]
            : ["thrown"];
        }
      };
      const shape = (buffer: ArrayBuffer): unknown => [
        Object.prototype.toString.call(buffer),
        buffer.byteLength,
        buffer.resizable,
        buffer.maxByteLength,
        buffer.detached,
      ];
      const page = 65_536;
      const memory = new WebAssembly.Memory({ initial: 1, maximum: 4 });
      const first = memory.buffer;
      const result: Record<string, unknown> = {
        first: shape(first),
        fixedSame: memory.toFixedLengthBuffer() === first,
      };
      const resizable = memory.toResizableBuffer();
      result.toResizable = [
        shape(first),
        shape(resizable),
        memory.buffer === resizable,
        memory.toResizableBuffer() === resizable,
      ];
      const view = new Uint8Array(resizable);
      result.grow = [memory.grow(1), shape(resizable), view.length];
      result.resizeUp = settle(() => {
        resizable.resize(3 * page);
        return [shape(resizable), view.length, memory.buffer === resizable];
      });
      result.resizeOdd = settle(() => resizable.resize(3 * page + 1));
      result.resizeDown = settle(() => resizable.resize(page));
      result.resizeSame = settle(() => {
        resizable.resize(3 * page);
        return shape(resizable);
      });
      result.resizeBeyond = settle(() => resizable.resize(5 * page));
      result.transfer = settle(() => resizable.transfer());
      result.transferFixed = settle(() => resizable.transferToFixedLength());
      result.postMessage = settle(() =>
        structuredClone(resizable, { transfer: [resizable] }),
      );
      const fixed = memory.toFixedLengthBuffer();
      result.toFixed = [
        shape(resizable),
        shape(fixed),
        memory.buffer === fixed,
      ];
      result.growFixed = [
        memory.grow(0),
        shape(fixed),
        memory.buffer === fixed,
      ];
      result.again = settle(() => {
        const next = memory.toResizableBuffer();
        return [shape(next), next === resizable];
      });
      const shared = new WebAssembly.Memory({
        initial: 1,
        maximum: 4,
        shared: true,
      });
      const sharedShape = (buffer: SharedArrayBuffer): unknown => [
        Object.prototype.toString.call(buffer),
        buffer.byteLength,
        buffer.growable,
        buffer.maxByteLength,
        Object.isFrozen(buffer),
      ];
      const fixedShared = shared.buffer as unknown as SharedArrayBuffer;
      const growable =
        shared.toResizableBuffer() as unknown as SharedArrayBuffer;
      const sharedView = new Uint8Array(growable);
      result.sharedResizable = [
        sharedShape(growable),
        sharedShape(fixedShared),
        (shared.buffer as unknown) === growable,
        (shared.toResizableBuffer() as unknown) === growable,
      ];
      result.sharedGrow = settle(() => {
        growable.grow(2 * page);
        return [sharedShape(growable), sharedView.length];
      });
      result.sharedGrowOdd = settle(() => growable.grow(2 * page + 3));
      result.sharedGrowDown = settle(() => growable.grow(page));
      result.sharedMemoryGrow = [
        shared.grow(1),
        sharedShape(growable),
        (shared.buffer as unknown) === growable,
      ];
      const sharedFixed =
        shared.toFixedLengthBuffer() as unknown as SharedArrayBuffer;
      result.sharedFixed = [
        sharedShape(sharedFixed),
        (shared.buffer as unknown) === sharedFixed,
        sharedShape(growable),
      ];
      const unbounded = new WebAssembly.Memory({ initial: 1 });
      result.fixedTransfer = settle(() => unbounded.buffer.transfer());
      result.fixedPost = settle(() =>
        structuredClone(unbounded.buffer, { transfer: [unbounded.buffer] }),
      );
      result.fixedAfter = shape(unbounded.buffer);
      result.unbounded = settle(() => unbounded.toResizableBuffer());
      const method = (name: string): ((...args: Array<unknown>) => unknown) =>
        Reflect.get(WebAssembly.Memory.prototype, name) as (
          ...args: Array<unknown>
        ) => unknown;
      result.lengths = [
        method("toResizableBuffer").length,
        method("toFixedLengthBuffer").length,
      ];
      result.receiver = settle(() =>
        Reflect.apply(method("toResizableBuffer"), {}, []),
      );
      return result;
    },
  },
  gc: {
    title: "passes GC objects and i31 values to JavaScript like Chromium",
    isolation: [false],
    run: async () => {
      const settle = (run: () => unknown): unknown => {
        try {
          return ["ok", run()];
        } catch (error) {
          return error instanceof Error
            ? [error.constructor.name, error.message]
            : ["thrown"];
        }
      };
      const bytes = new Uint8Array([
        0, 97, 115, 109, 1, 0, 0, 0, 1, 25, 5, 95, 1, 127, 1, 96, 0, 1, 100, 0,
        96, 1, 110, 1, 110, 96, 1, 110, 1, 127, 96, 1, 127, 1, 110, 3, 5, 4, 1,
        2, 3, 4, 7, 30, 4, 4, 109, 97, 107, 101, 0, 0, 2, 105, 100, 0, 1, 8,
        105, 115, 83, 116, 114, 117, 99, 116, 0, 2, 3, 105, 51, 49, 0, 3, 10,
        29, 4, 7, 0, 65, 42, 251, 0, 0, 11, 4, 0, 32, 0, 11, 7, 0, 32, 0, 251,
        20, 0, 11, 6, 0, 32, 0, 251, 28, 11,
      ]);
      const exports = new WebAssembly.Instance(new WebAssembly.Module(bytes))
        .exports as Record<string, (...args: Array<unknown>) => unknown>;
      const call = (name: string, ...args: Array<unknown>): unknown =>
        exports[name]?.(...args);
      const struct = call("make") as object;
      const marker = {};
      return {
        type: typeof struct,
        prototype: Object.getPrototypeOf(struct) as unknown,
        same: call("id", struct) === struct,
        mapKey: new Map([[struct, 1]]).get(call("id", struct) as object),
        isStruct: [struct, 5, marker, null].map((value) =>
          call("isStruct", value),
        ),
        i31: [7, -1, 2 ** 30, -(2 ** 30)].map((value) => call("i31", value)),
        roundTrip: [7, 2 ** 30, -0, 1.5, "x", true, undefined].map((value) =>
          Object.is(call("id", value), value),
        ),
        marker: call("id", marker) === marker,
        foo: Reflect.get(struct, "foo") as unknown,
        has: "foo" in struct,
        keys: Object.keys(struct),
        set: settle(() => Reflect.set(struct, "foo", 1)),
        receiver: settle(() => {
          const target = {};
          return [Reflect.set(struct, "foo", 1, target), target];
        }),
        child: settle(() => {
          const child = Object.create(struct) as Record<string, unknown>;
          child.foo = 1;
          return child.foo;
        }),
        define: settle(() => Object.defineProperty(struct, "foo", {})),
        remove: settle(() => Reflect.deleteProperty(struct, "foo")),
        setPrototype: settle(() => Reflect.setPrototypeOf(struct, {})),
        extensible: Object.isExtensible(struct),
        freeze: settle(() => Object.freeze(struct)),
        json: JSON.stringify([struct]),
        tag: Object.prototype.toString.call(struct),
      };
    },
  },
  strings: {
    title: "runs the JS string builtins and string constants like Chromium",
    isolation: [false],
    run: async () => {
      const settle = (run: () => unknown): unknown => {
        try {
          return ["ok", run()];
        } catch (error) {
          return error instanceof Error
            ? [error.constructor.name, error.message]
            : ["thrown"];
        }
      };
      const text = (value: string): Array<number> => [
        value.length,
        ...[...value].map((character) => character.codePointAt(0) ?? 0),
      ];
      const vector = (items: Array<Array<number>>): Array<number> => [
        items.length,
        ...items.flat(),
      ];
      const section = (
        id: number,
        items: Array<Array<number>>,
      ): Array<number> => {
        const body = vector(items);
        const size: Array<number> = [];
        for (let rest = body.length; ; rest >>>= 7) {
          size.push(rest < 128 ? rest : (rest & 127) | 128);
          if (rest < 128) break;
        }
        return [id, ...size, ...body];
      };
      const builtin = (name: string, type: number): Array<number> => [
        ...text("wasm:js-string"),
        ...text(name),
        0,
        type,
      ];
      const exported = (
        name: string,
        kind: number,
        index: number,
      ): Array<number> => [...text(name), kind, index];
      const bytes = new Uint8Array([
        0,
        97,
        115,
        109,
        1,
        0,
        0,
        0,
        ...section(1, [
          [96, 1, 111, 1, 100, 111],
          [96, 2, 111, 127, 1, 127],
          [96, 1, 111, 1, 127],
          [94, 119, 1],
          [96, 3, 99, 3, 127, 127, 1, 100, 111],
          [96, 3, 111, 99, 3, 127, 1, 127],
          [96, 1, 127, 1, 100, 3],
        ]),
        ...section(2, [
          builtin("cast", 0),
          builtin("charCodeAt", 1),
          builtin("length", 2),
          builtin("fromCharCodeArray", 4),
          builtin("intoCharCodeArray", 5),
          [...text("'"), ...text("hello"), 3, 100, 111, 0],
        ]),
        ...section(3, [[6]]),
        ...section(7, [
          exported("cast", 0, 0),
          exported("charCodeAt", 0, 1),
          exported("length", 0, 2),
          exported("fromArray", 0, 3),
          exported("intoArray", 0, 4),
          exported("makeArray", 0, 5),
          exported("hello", 3, 0),
        ]),
        ...section(10, [[7, 0, 32, 0, 251, 7, 3, 11]]),
      ]);
      const options = { builtins: ["js-string"], importedStringConstants: "'" };
      const broken = (imports: Array<Array<number>>): Uint8Array<ArrayBuffer> =>
        new Uint8Array([
          0,
          97,
          115,
          109,
          1,
          0,
          0,
          0,
          ...section(1, [
            [96, 1, 111, 1, 100, 111],
            [96, 2, 111, 127, 1, 127],
          ]),
          ...section(2, imports),
        ]);
      const rejected = [
        broken([builtin("length", 0), builtin("cast", 1)]),
        broken([builtin("cast", 0), [...text("'"), ...text("x"), 3, 127, 1]]),
        broken([builtin("cast", 0), [...text("'"), ...text("x"), 3, 111, 0]]),
      ].map((module) =>
        settle(
          () =>
            new WebAssembly.Module(module, options) instanceof
            WebAssembly.Module,
        ),
      );
      const module = new WebAssembly.Module(bytes, options);
      const exports = new WebAssembly.Instance(module).exports as Record<
        string,
        (...args: Array<unknown>) => unknown
      >;
      const call = (name: string, ...args: Array<unknown>): unknown =>
        settle(() => exports[name]?.(...args));
      const array = exports.makeArray?.(4);
      return {
        rejected,
        imports: WebAssembly.Module.imports(module),
        plainImports: WebAssembly.Module.imports(new WebAssembly.Module(bytes))
          .length,
        validate: [
          WebAssembly.validate(bytes, options),
          WebAssembly.validate(bytes, { builtins: ["js-string"] }),
        ],
        hello: (exports.hello as unknown as WebAssembly.Global)
          .value as unknown,
        cast: [call("cast", "x"), call("cast", 5), call("cast", null)],
        charCodeAt: [call("charCodeAt", "ab", 1), call("charCodeAt", "ab", 2)],
        length: call("length", "héllo"),
        into: call("intoArray", "wasm", array, 0),
        from: [
          call("fromArray", array, 0, 4),
          call("fromArray", array, 2, 4),
          call("fromArray", array, 3, 2),
          call("fromArray", array, 2, 5),
          call("fromArray", null, 0, 0),
        ],
        intoTooLong: call("intoArray", "wasm!", array, 0),
        cloned: settle(() => {
          const copy = structuredClone(module);
          const cast = new WebAssembly.Instance(copy).exports.cast as (
            value: unknown,
          ) => unknown;
          return [WebAssembly.Module.imports(copy).length, cast("y")];
        }),
        catchable: settle(() => {
          try {
            exports.cast?.(1);
          } catch (error) {
            return error instanceof WebAssembly.RuntimeError;
          }
          return false;
        }),
      };
    },
  },
  sharing: {
    title: "shares memories and modules like Chromium",
    isolation: [false, true],
    run: async ({ add }) => {
      const settle = (run: () => unknown): unknown => {
        try {
          return ["ok", Object.prototype.toString.call(run())];
        } catch (error) {
          return [(error as Error).name, (error as Error).message];
        }
      };
      const memory = new WebAssembly.Memory({
        initial: 1,
        maximum: 4,
        shared: true,
      });
      const first = memory.buffer;
      const isSame = memory.buffer === first;
      const grown = memory.grow(1);
      const second = memory.buffer;
      const module = new WebAssembly.Module(new Uint8Array(add ?? []));
      const result: Record<string, unknown> = {
        isolated: Reflect.get(globalThis, "crossOriginIsolated"),
        tag: Object.prototype.toString.call(first),
        same: isSame,
        frozen: [
          Object.isFrozen(first),
          first.byteLength,
          Reflect.get(first, "growable"),
        ],
        grown,
        after: [first.byteLength, second.byteLength, first === second],
        past: settle(() => memory.grow(5)),
        missing: settle(
          () => new WebAssembly.Memory({ initial: 1, shared: true }),
        ),
        plain: settle(() =>
          structuredClone(new WebAssembly.Memory({ initial: 1 })),
        ),
        memory: settle(() => structuredClone(memory)),
        module: settle(() => structuredClone(module)),
      };
      if (result.isolated !== true) return result;
      const clone = structuredClone(memory);
      new Uint8Array(clone.buffer)[5] = 42;
      const copy = structuredClone(module);
      const { exports } = new WebAssembly.Instance(copy);
      return {
        ...result,
        shared: [
          new Uint8Array(memory.buffer)[5],
          clone === memory,
          clone instanceof WebAssembly.Memory,
          clone.buffer.byteLength,
        ],
        copied: [
          copy === module,
          (exports.add as (a: number, b: number) => number)(2, 3),
        ],
      };
    },
  },
  workers: {
    title: "hands modules and shared memories to workers like Chromium",
    isolation: [true],
    run: async ({ add }) => {
      const module = new WebAssembly.Module(new Uint8Array(add ?? []));
      const memory = new WebAssembly.Memory({
        initial: 1,
        maximum: 2,
        shared: true,
      });
      const source = `onmessage = ({ data }) => {
    const { exports } = new WebAssembly.Instance(data.module);
    const view = new Int32Array(data.memory.buffer);
    Atomics.store(view, 1, exports.add(40, 2));
    postMessage([
      Object.prototype.toString.call(data.module),
      data.memory instanceof WebAssembly.Memory,
      data.memory.buffer.byteLength,
    ]);
  };`;
      const worker = new Worker(
        URL.createObjectURL(new Blob([source], { type: "text/javascript" })),
      );
      const reply = new Promise<unknown>((resolve) => {
        worker.addEventListener("message", (event) => resolve(event.data), {
          once: true,
        });
      });
      worker.postMessage({ module, memory });
      const answer = await reply;
      worker.terminate();
      return [answer, Atomics.load(new Int32Array(memory.buffer), 1)];
    },
  },
  atomics: {
    title:
      "wakes WebAssembly and JavaScript waiters across workers like Chromium",
    isolation: [true],
    run: atomicsProbe,
  },
};
