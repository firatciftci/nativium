import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runInThisContext } from "node:vm";
import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  defineModule,
  defineView,
  ModuleOptions,
  ViewOptions,
} from "@nativium/core/native";
import { descriptor, transformSpec } from "#native/generate-js";
import { generateKotlin } from "#native/generate-kotlin";
import { generateSwift } from "#native/generate-swift";
import { parseSpec, SPEC_SOURCES, SpecError, specModule } from "#native/spec";
import { problem } from "#native/validate";
import { Reader, Writer } from "#native/wire";
import { File as WebFile } from "#web/form-data";

const fixtures = path.join(import.meta.dirname, "fixtures", "specs");
const golden = path.join(fixtures, "golden");

function load(name: string): NonNullable<ReturnType<typeof parseSpec>> {
  const file = path.join(fixtures, name);
  const spec = parseSpec(file, readFileSync(file, "utf8"));
  if (spec == null) throw new Error(`${name} has no spec`);
  return spec;
}

function parse(code: string): ReturnType<typeof parseSpec> {
  return parseSpec(
    "inline.native.ts",
    `import { defineModule, type Event, type Int } from "@nativium/core/native";\n${code}`,
  );
}

function view(body: string): ReturnType<typeof parseSpec> {
  return parseSpec(
    "inline.native.ts",
    `import { defineView, type Bindable, type Event } from "@nativium/core/native";\nexport interface V { ${body} }\nexport default defineView<V>("V", { ios: { uikit: "VView" }, android: { view: "VView" }, web: async () => import("./v.ts") });`,
  );
}

function worker(body: string, options = ""): string {
  return `export interface A { ${body} }\nexport default defineModule<A>("A", { workers: true${options} });`;
}

function spec(body: string): string {
  return `export interface A { ${body} }\nexport default defineModule<A>("A", {});`;
}

function camera(options: string): string {
  return `import { defineModule } from "@nativium/core/native";\nexport interface Camera { open(): void }\nexport default defineModule<Camera>("Camera", { ${options} });`;
}

const moduleWith = (options: string) => () =>
  parse(
    `export interface A { go(): void }\nexport default defineModule<A>("A", { ${options} });`,
  );

const viewWith = (options: string) => () =>
  parseSpec(
    "inline.native.ts",
    `import { defineView } from "@nativium/core/native";\nexport interface V { props: { on: boolean } }\nexport default defineView<V>("V", { ${options} });`,
  );

describe("the generators", () => {
  for (const name of [
    "kitchen.native.ts",
    "device.native.ts",
    "deck.native.ts",
    "contacts.native.ts",
    "hasher.native.ts",
    "codec.native.ts",
  ]) {
    const base = name.replace(".native.ts", "");
    it(`matches the golden files for ${name}`, async () => {
      const spec = load(name);
      const code = readFileSync(path.join(fixtures, name), "utf8");
      await expect(generateSwift(spec, name)).toMatchFileSnapshot(
        path.join(golden, `${base}.swift`),
      );
      await expect(generateKotlin(spec, name)).toMatchFileSnapshot(
        path.join(golden, `${base}.kt`),
      );
      await expect(transformSpec(code, spec, "native")).toMatchFileSnapshot(
        path.join(golden, `${base}.native.js`),
      );
      await expect(transformSpec(code, spec, "web")).toMatchFileSnapshot(
        path.join(golden, `${base}.web.js`),
      );
    });
  }

  it("names an inline event detail after the module's type on a dotted module name", () => {
    const found = parse(
      `export interface A { state: Event<{ state: string }> }\nexport default defineModule<A>("sn.status", {});`,
    );
    if (found == null) throw new Error("no spec");
    const swift = generateSwift(found, "inline.native.ts");
    const kotlin = generateKotlin(found, "inline.native.ts");
    expect(swift).toContain("struct SnStatusStateDetail:");
    expect(kotlin).toContain("data class SnStatusStateDetail(");
    expect(`${swift}${kotlin}`).not.toMatch(/sn\.status[A-Z]/);
  });

  it("escapes props named after Swift and Kotlin keywords and keeps them out of the Observable macro", () => {
    const found = view(
      "props: { open: boolean; default: string; in: number; object: boolean; when: string }; events: { is: Event<{ val: string }> }",
    );
    if (found == null) throw new Error("no spec");
    const swift = generateSwift(found, "inline.native.ts");
    const observable = swift.slice(
      swift.indexOf("final class VObservableProps"),
    );
    expect(observable.slice(0, observable.indexOf("\n}\n"))).not.toMatch(
      /^ {2}var `\w+`: [^{\n]+$/m,
    );
    expect(swift).toContain(
      "  var __open: Bool\n  var `open`: Bool {\n    get { __open }\n    set { __open = newValue }\n  }",
    );
    expect(swift).toContain("    __in = props.`in`");
    expect(swift).toContain(
      "    if changed.contains(.`default`) { `default` = props.`default` }",
    );
    expect(swift).toContain("  var object: Bool\n");
    expect(swift).toContain("  case `is`");
    const kotlin = generateKotlin(found, "inline.native.ts");
    expect(kotlin).toContain("  val `in`: Double,");
    expect(kotlin).toContain("  val `object`: Boolean get() = bits and 8 != 0");
    expect(kotlin).toContain("`when` = r.string()");
    expect(kotlin).toContain("  fun `is`(detail: VIsDetail)");
  });

  it("matches the golden files for every kind of view", async () => {
    const name = "gauge.native.ts";
    const spec = load(name);
    const code = readFileSync(path.join(fixtures, name), "utf8");
    const golden$ = (file: string): string => path.join(golden, file);
    await expect(generateSwift(spec, name)).toMatchFileSnapshot(
      golden$("gauge.swift"),
    );
    await expect(
      generateSwift(
        { ...spec, ios: { kind: "swiftui", type: "GaugeContent" } },
        name,
      ),
    ).toMatchFileSnapshot(golden$("gauge.swiftui.swift"));
    await expect(generateKotlin(spec, name)).toMatchFileSnapshot(
      golden$("gauge.kt"),
    );
    await expect(
      generateKotlin(
        { ...spec, android: { kind: "compose", type: "GaugeContent" } },
        name,
      ),
    ).toMatchFileSnapshot(golden$("gauge.compose.kt"));
    await expect(transformSpec(code, spec, "native")).toMatchFileSnapshot(
      golden$("gauge.native.js"),
    );
    await expect(transformSpec(code, spec, "web")).toMatchFileSnapshot(
      golden$("gauge.web.js"),
    );
  });

  it("names a module after its package and its implementations after the spec", () => {
    const root = mkdtempSync(path.join(tmpdir(), "nativium-spec-"));
    const file = path.join(root, "src", "camera.native.ts");
    const named = 'ios: "CameraModule", android: "Cameras.Front"';
    try {
      const unnamed = parseSpec(file, camera(named));
      expect([unnamed?.name, unnamed?.package]).toEqual(["app/Camera", "app"]);
      writeFileSync(path.join(root, "package.json"), '{ "private": true }');
      expect(parseSpec(file, camera(named))?.name).toBe("app/Camera");
      writeFileSync(
        path.join(root, "package.json"),
        '{ "name": "@acme/camera" }',
      );
      const spec = parseSpec(file, camera(named));
      if (spec == null) throw new Error("no spec");
      expect(spec).toMatchObject({
        name: "@acme/camera/Camera",
        type: "Camera",
        package: "@acme/camera",
        ios: { kind: "module", type: "CameraModule" },
        android: { kind: "module", type: "Cameras.Front" },
      });
      expect(generateSwift(spec, "camera.native.ts")).toContain(
        'extension CameraSpec {\n  static var nativeName: String { "@acme/camera/Camera" }',
      );
      expect(generateKotlin(spec, "camera.native.ts", "com.acme")).toContain(
        "\npackage com.acme\n",
      );
      expect(transformSpec(camera(named), spec, "native")).toContain(
        'defineModule<Camera>("@acme/camera/Camera", {',
      );
      expect(parseSpec(file, camera(""))).toMatchObject({
        ios: null,
        android: null,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("requires an implementation for each platform in the types", () => {
    type Both = { ios: string; android: string };
    expectTypeOf<Both>().toExtend<ModuleOptions<object>>();
    expectTypeOf<Omit<Both, "ios">>().not.toExtend<ModuleOptions<object>>();
    expectTypeOf<Omit<Both, "android">>().not.toExtend<ModuleOptions<object>>();
    type Views = { ios: { uikit: string }; android: { view: string } };
    type Options = ViewOptions<{ props: object }>;
    expectTypeOf<Views>().toExtend<Options>();
    expectTypeOf<Omit<Views, "ios">>().not.toExtend<Options>();
    expectTypeOf<Omit<Views, "android">>().not.toExtend<Options>();
    expectTypeOf<Parameters<typeof defineModule<object>>[1]>().toEqualTypeOf<
      ModuleOptions<object>
    >();
    expectTypeOf<
      Parameters<typeof defineView<{ props: object }>>[1]
    >().toEqualTypeOf<Options>();
  });

  it("rejects an implementation it can't name", () => {
    expect(moduleWith('ios: { uikit: "AView" }')).toThrow(
      /^inline\.native\.ts:3:\d+: a module's ios is the name of its class, such as ios: "CameraModule"$/,
    );
    expect(moduleWith("android: AModule")).toThrow(
      /android must name the implementation in a string literal/,
    );
    expect(moduleWith('android: "a.b-c"')).toThrow(
      /"a\.b-c" can't name a Kotlin type; write the type's name alone, without the namespace/,
    );
    expect(viewWith('ios: "VView"')).toThrow(
      /a view's ios says what kind of view it names: \{ uikit: "Name" \} for a UIView, or \{ swiftui: "Name" \} for a SwiftUI view/,
    );
    expect(viewWith('android: { uikit: "VView" }')).toThrow(
      /a view's android says what kind of view it names: \{ view: "Name" \} for an Android View, or \{ compose: "Name" \} for a Compose object/,
    );
    expect(
      viewWith(
        'ios: { swiftui: "VContent" }, android: { compose: "V.Content" }',
      )(),
    ).toMatchObject({
      ios: { kind: "swiftui", type: "VContent" },
      android: { kind: "compose", type: "V.Content" },
    });
  });

  it("rejects a native class from another package", () => {
    const root = mkdtempSync(path.join(tmpdir(), "nativium-spec-"));
    const write = (name: string, code: string): string => {
      const file = path.join(root, name, "track.native.ts");
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(
        path.join(root, name, "package.json"),
        JSON.stringify({ name }),
      );
      writeFileSync(file, code);
      return file;
    };
    try {
      write(
        "library",
        `import { defineModule, NativeObject } from "@nativium/core/native";\nexport declare class Track extends NativeObject { play(): void }\nexport interface Library { first(): Track }\nexport default defineModule<Library>("Library", {});`,
      );
      const code = `import { defineModule } from "@nativium/core/native";\nimport type { Track } from "../library/track.native.ts";\nexport interface Player { queue(track: Track): void }\nexport default defineModule<Player>("Player", {});`;
      const file = write("player", code);
      expect(() => parseSpec(file, code)).toThrow(
        "Track belongs to library, and packages can't share a native class; declare the class in this package, or pass an id or a record instead",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects a requirement that the spec doesn't declare or that runs synchronously", () => {
    expect(() =>
      parseSpec(
        "inline.native.ts",
        spec("/** @requires camera */ snap(): Promise<void>;"),
      ),
    ).toThrow(
      "snap requires camera, which the spec doesn't declare in permissions",
    );
    expect(() =>
      parseSpec(
        "inline.native.ts",
        `export interface A { /** @requires camera */ snap(): void; }\nexport default defineModule<A>("A", { permissions: { camera: "Take photos" } });`,
      ),
    ).toThrow("snap requires camera, so it must return a Promise");
  });

  it("rejects what a worker-enabled spec can't carry", () => {
    expect(() =>
      parseSpec(
        "inline.native.ts",
        worker("watch(each: (value: number) => void): void;"),
      ),
    ).toThrow(
      "A.watch uses a function, which a spec with workers: true can't use",
    );
    expect(() =>
      parseSpec(
        "inline.native.ts",
        worker("read(): ReadableStream<Uint8Array>;"),
      ),
    ).toThrow(
      "A.read uses a ReadableStream, which a spec with workers: true can't use",
    );
    expect(() =>
      parseSpec(
        "inline.native.ts",
        worker(
          "/** @requires camera */ snap(): Promise<void>;",
          `, permissions: { camera: "Take photos" }`,
        ),
      ),
    ).toThrow(
      "A declares permissions, and a spec with workers: true can't declare permissions",
    );
  });

  it("leaves the web implementation out of a release build for devices", () => {
    const name = "gauge.native.ts";
    const code = readFileSync(path.join(fixtures, name), "utf8");
    const release = transformSpec(code, load(name), "native", false);
    expect(release).toContain("web: undefined");
    expect(release).not.toContain("web-gauge.ts");
  });

  it("rejects views that can't be generated", () => {
    expect(view("props: { on: boolean }")?.view?.props).toEqual([
      { name: "on", type: { kind: "boolean" }, bindable: null },
    ]);
    expect(() => view("props: { on: Bindable<boolean> }")).toThrow(
      "V's on binds through the change event, which V doesn't declare",
    );
    expect(() =>
      view("props: { on: boolean }; methods: { close(): void }"),
    ).toThrow("V can't name a member close");
    const many = Array.from({ length: 32 }, (_, index) => `p${index}: number`);
    expect(() => view(`props: { ${many.join("; ")} }`)).toThrow(
      "V has more than 31 props",
    );
  });

  it("changes the hash when the shape changes and keeps it when only docs change", () => {
    const one = parse(
      `export interface A { /** one */ f(x: number): void }\nexport default defineModule<A>("A", {});`,
    );
    const two = parse(
      `export interface A { /** two */ f(x: number): void }\nexport default defineModule<A>("A", {});`,
    );
    const three = parse(
      `export interface A { f(x: string): void }\nexport default defineModule<A>("A", {});`,
    );
    expect(one?.hash).toBe(two?.hash);
    expect(one?.hash).not.toBe(three?.hash);
  });

  it("rejects types that can't cross to native code", () => {
    expect(() =>
      parse(
        `export interface A { f(x: any): void }\nexport default defineModule<A>("A", {});`,
      ),
    ).toThrow(SpecError);
    expect(() =>
      parse(
        `export interface A { f(x: [number, string]): void }\nexport default defineModule<A>("A", {});`,
      ),
    ).toThrow(SpecError);
    expect(() =>
      parse(
        `export interface A { f(x: Missing): void }\nexport default defineModule<A>("A", {});`,
      ),
    ).toThrow(/Missing/);
  });

  it("allows signals, functions, and streams only where they can cross", () => {
    expect(() => parse(spec("f(signal: AbortSignal): void"))).toThrow(
      /must return a Promise or a ReadableStream/,
    );
    expect(() => parse(spec("f(): Promise<ReadableStream<number>>"))).toThrow(
      /a function's|must not be async|which only/,
    );
    expect(() => parse(spec("readonly x: ReadableStream<number>"))).toThrow(
      /which only a method's parameters or result can use/,
    );
    expect(() =>
      parse(spec("f(cb: (a: number, b: number) => void): void")),
    ).toThrow(/pass one record instead/);
    expect(() => parse(spec("f(cb?: () => void): void"))).toThrow(
      /make it required/,
    );
    expect(() =>
      parse(spec("f(a: AbortSignal, b: AbortSignal): Promise<void>")),
    ).toThrow(/more than one AbortSignal/);
    expect(() => parse(spec("f(cb: () => () => void): void"))).toThrow(
      /which only/,
    );
  });

  it("allows native objects anywhere but in a function's signature", () => {
    const session = "export declare class S { constructor(name: string); }\n";
    expect(() =>
      parse(`${session}${spec("f(cb: (s: S) => void): void")}`),
    ).toThrow(/passes the native object S to a function/);
    expect(
      parse(
        `${session}export interface P { s: S; all: Array<S> }\n${spec("f(s?: S, p?: P): S | null; g(): Promise<Record<string, S>>; readonly s: S; e: Event<P>")}`,
      )?.classes.map((each) => each.name),
    ).toEqual(["S"]);
  });

  it("takes classes from another spec through its import", () => {
    const deck = load("deck.native.ts");
    expect(deck.classes).toEqual([]);
    expect(deck.externals).toEqual([
      {
        name: "Session",
        module: "Kitchen",
        hash: load("kitchen.native.ts").hash,
        source: "./kitchen.native.ts",
      },
    ]);
    const code = readFileSync(path.join(fixtures, "deck.native.ts"), "utf8");
    const edited = code.replace("./kitchen.native.ts", "./device.native.ts");
    expect(() =>
      parseSpec(path.join(fixtures, "deck.native.ts"), edited),
    ).toThrow(/declares no native class Session/);
    const kitchen = readFileSync(
      path.join(fixtures, "kitchen.native.ts"),
      "utf8",
    );
    const changed = parseSpec(
      path.join(fixtures, "deck.native.ts"),
      code,
      (file) =>
        file.endsWith("kitchen.native.ts")
          ? kitchen.replace("rate: number;", "rate: Int;")
          : readFileSync(file, "utf8"),
    );
    expect(changed?.hash).not.toBe(deck.hash);
  });

  it("leaves files without a definition alone", () => {
    expect(parse("export const x = 1;")).toBeNull();
  });
});

function codec(
  name: string,
): Record<string, (...args: Array<unknown>) => unknown> {
  const { prelude } = descriptor(load(name));
  const names = [...prelude.matchAll(/function ([ed]\$\w+)/g)].map(
    (match) => match[1] ?? "",
  );
  return runInThisContext(
    `(() => {\n${prelude}\nreturn { ${names.join(", ")} };\n})()`,
  ) as Record<string, (...args: Array<unknown>) => unknown>;
}

function roundTrip(
  encode: (writer: Writer) => void,
  decode: (reader: Reader) => unknown,
): unknown {
  const writer = new Writer(
    new ArrayBuffer(4),
    (size) => new ArrayBuffer(size),
  );
  encode(writer);
  return decode(new Reader(writer.buffer, writer.offset));
}

describe("the wire format", () => {
  it("round-trips a file with its name, type, and modification time", async () => {
    const file = new WebFile(["hello"], "a.txt", {
      type: "text/plain",
      lastModified: 1000,
    });
    const back = roundTrip(
      (writer) => writer.file(file),
      (reader) => reader.file(),
    ) as File;
    expect([back.name, back.type, back.lastModified]).toEqual([
      "a.txt",
      "text/plain",
      1000,
    ]);
    expect(await back.text()).toBe("hello");
  });

  it("round-trips records and tagged unions", () => {
    const types = codec("kitchen.native.ts");
    const circle = { kind: "circle", center: { x: 1.5, y: -2 }, radius: 3 };
    const square = { kind: "square", side: 4 };
    for (const shape of [circle, square])
      expect(
        roundTrip(
          (w) => types.e$Shape?.(w, shape),
          (r) => types.d$Shape?.(r),
        ),
      ).toEqual(shape);
  });

  it("round-trips strings, buffers, maps, optionals, bigints, and JSON", () => {
    const text = "héllo, 世界 🎉";
    expect(
      roundTrip(
        (w) => w.str(text),
        (r) => r.str(),
      ),
    ).toBe(text);
    const bytes = new Uint8Array([1, 2, 250]);
    expect(
      roundTrip(
        (w) => w.buf(bytes),
        (r) => r.buf("Uint8Array"),
      ),
    ).toEqual(bytes);
    const table = { a: 1, b: 2 };
    expect(
      roundTrip(
        (w) => w.dict(table, (writer, value) => writer.f64(value)),
        (r) => r.dict((reader) => reader.f64()),
      ),
    ).toEqual(table);
    expect(
      roundTrip(
        (w) => w.opt(null, (writer, value: number) => writer.f64(value)),
        (r) => r.opt((reader) => reader.f64(), null),
      ),
    ).toBeNull();
    expect(
      roundTrip(
        (w) => w.i64(-(2n ** 60n)),
        (r) => r.i64(),
      ),
    ).toBe(-(2n ** 60n));
    const json = { list: [1, "two", null, true], nested: { ok: false } };
    expect(
      roundTrip(
        (w) => w.json(json),
        (r) => r.json(),
      ),
    ).toEqual(json);
  });

  it("rejects truncated data with a DataError", () => {
    const writer = new Writer(
      new ArrayBuffer(16),
      (size) => new ArrayBuffer(size),
    );
    writer.str("long text");
    expect(() => new Reader(writer.buffer, 6).str()).toThrow(
      expect.objectContaining({ name: "DataError" }),
    );
  });
});

describe("the development validators", () => {
  it("names the field and the expected type", () => {
    const spec = load("kitchen.native.ts");
    const types = structuredClone({
      enums: Object.fromEntries(
        spec.enums.map((item) => [item.name, item.values]),
      ),
      records: Object.fromEntries(
        spec.records.map((item) => [item.name, item.fields]),
      ),
      unions: Object.fromEntries(spec.unions.map((item) => [item.name, item])),
    }) as Parameters<typeof problem>[0];
    expect(
      problem(types, { kind: "union", name: "Shape" }, { kind: "oval" }),
    ).toBe('.kind must be "circle" or "square", got "oval"');
    expect(
      problem(
        types,
        { kind: "union", name: "Shape" },
        { kind: "circle", center: { x: 1 }, radius: 2 },
      ),
    ).toBe(".center .y must be a number, got undefined");
    expect(problem(types, { kind: "enum", name: "Mode" }, "slow")).toBe(
      'must be "fast" or "slow-motion", got "slow"',
    );
    expect(problem(types, { kind: "int" }, 1.5)).toBe(
      "must be a 32-bit integer, got 1.5",
    );
  });
});

describe("compiled specs in a package", () => {
  const compiled = `import { defineModule } from "@nativium/core/native";\nexport default defineModule("A", {});\n`;

  it("reads the spec from native-specs and refuses a compiled spec without it", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "sn-spec-"));
    try {
      const file = path.join(directory, "src", "a.native.js");
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(path.join(directory, "package.json"), "{}");
      writeFileSync(file, compiled);
      expect(() => specModule(file, compiled)).toThrow(
        `${file} is a compiled native module spec; publish its .native.ts file in the package and point the package's exports at it`,
      );
      const source = path.join(directory, SPEC_SOURCES, "src", "a.native.ts");
      mkdirSync(path.dirname(source), { recursive: true });
      writeFileSync(
        source,
        `import { defineModule } from "@nativium/core/native";\nexport interface A { ping(): void }\nexport default defineModule<A>("A", {});\n`,
      );
      expect(specModule(file, compiled)?.file).toBe(source);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
