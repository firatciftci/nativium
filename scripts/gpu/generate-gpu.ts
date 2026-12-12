import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..", "..");
const DAWN_HEADERS =
  "dawn-v20261210.185708/x/dawn-headers-012d339b80be5c3eed5222a915f866ab0c15958f/dawn-headers/include";
const include = path.join(
  os.homedir(),
  ".cache",
  "sveltenative",
  "gpu-downloads",
  DAWN_HEADERS,
);
const header = readFileSync(path.join(include, "dawn", "webgpu.h"), "utf8");

const SCALARS: Record<string, string> = {
  uint8_t: "u8",
  uint16_t: "u16",
  uint32_t: "u32",
  int32_t: "i32",
  int: "i32",
  uint64_t: "u64",
  int64_t: "i64",
  size_t: "usize",
  float: "f32",
  double: "f64",
  char: "c_char",
  void: "c_void",
  WGPUBool: "u32",
  WGPUFlags: "u64",
};

function rustType(text: string): string {
  const compact = text
    .replaceAll("WGPU_NULLABLE", "")
    .replaceAll(/\bstruct\s+/g, "")
    .replaceAll(/\s+/g, " ")
    .trim();
  const stars = (compact.match(/\*/g) ?? []).length;
  if (stars === 0) return SCALARS[compact] ?? compact;
  const tokens = compact.split(/\s*\*\s*/);
  const base = tokens[0]!.replace(/\bconst\b/, "").trim();
  const isConst = /\bconst\b/.test(tokens[0]!);
  let result = SCALARS[base] ?? base;
  for (let level = 0; level < stars; level++) {
    const qualifier =
      level === 0
        ? isConst
          ? "*const"
          : "*mut"
        : /const\s*$/.test(tokens[level] ?? "")
          ? "*const"
          : "*mut";
    result = `${qualifier} ${result}`;
  }
  return result;
}

const KEYWORDS = new Set([
  "type",
  "ref",
  "match",
  "mod",
  "move",
  "fn",
  "impl",
  "loop",
  "use",
  "where",
  "self",
  "box",
  "in",
]);

function ident(name: string): string {
  return KEYWORDS.has(name) ? `r#${name}` : name;
}

function splitParams(list: string): Array<{ name: string; type: string }> {
  const trimmed = list.trim();
  if (trimmed === "" || trimmed === "void") return [];
  return trimmed.split(",").map((param) => {
    const text = param.trim();
    const name = /\w+$/.exec(text)![0];
    return { name: ident(name), type: rustType(text.slice(0, -name.length)) };
  });
}

function functionType(params: string, returned: string): string {
  const args = splitParams(params)
    .map((param) => `${param.name}: ${param.type}`)
    .join(", ");
  const result = rustType(returned.replace("WGPU_NULLABLE", ""));
  return `Option<unsafe extern "C" fn(${args})${result === "c_void" ? "" : ` -> ${result}`}>`;
}

const lines: Array<string> = [
  "#![allow(non_camel_case_types, non_snake_case, non_upper_case_globals, dead_code)]",
  "",
  "use core::ffi::{c_char, c_void};",
  "",
];
const structs: Array<string> = [];

const handles = header.matchAll(
  /^typedef struct WGPU\w+Impl\* (WGPU\w+) WGPU_OBJECT_ATTRIBUTE;/gm,
);
for (const match of handles) lines.push(`pub type ${match[1]} = *mut c_void;`);

const cEnums = header.matchAll(
  /^typedef enum (WGPU\w+) \{\n([\s\S]*?)\n\} \1 WGPU_ENUM_ATTRIBUTE;/gm,
);
for (const match of cEnums) {
  const name = match[1]!;
  lines.push(`pub type ${name} = u32;`);
  const values = match[2]!.matchAll(/^\s+(\w+) = (0x[0-9A-Fa-f]+),?$/gm);
  for (const value of values)
    if (!value[1]!.endsWith("_Force32"))
      lines.push(`pub const ${value[1]}: ${name} = ${value[2]};`);
}

const flags = header.matchAll(/^typedef WGPUFlags (WGPU\w+);$/gm);
for (const match of flags) lines.push(`pub type ${match[1]} = u64;`);
const constants = header.matchAll(
  /^static const (WGPU\w+) (\w+) = (0x[0-9A-Fa-f]+);$/gm,
);
for (const match of constants)
  lines.push(`pub const ${match[2]}: ${match[1]} = ${match[3]};`);

const functions = header.matchAll(
  /^typedef (.+?) \(\*(WGPU\w+)\)\((.*)\) WGPU_FUNCTION_ATTRIBUTE;$/gm,
);
for (const match of functions)
  lines.push(`pub type ${match[2]} = ${functionType(match[3]!, match[1]!)};`);

const cStructs = header.matchAll(
  /^typedef struct (WGPU\w+) \{\n([\s\S]*?)\n\} \1 WGPU_STRUCTURE_ATTRIBUTE;/gm,
);
for (const match of cStructs) {
  const name = match[1]!;
  structs.push(name);
  lines.push(
    "",
    "#[repr(C)]",
    "#[derive(Clone, Copy)]",
    `pub struct ${name} {`,
  );
  const members = match[2]!.split("\n");
  for (const member of members) {
    const text = member.trim();
    const field = /\w+(?=;$)/.exec(text);
    if (field == null) throw new Error(`unparsed member in ${name}: ${member}`);
    lines.push(
      `    pub ${ident(field[0])}: ${rustType(text.slice(0, field.index))},`,
    );
  }
  lines.push("}");
}

const scratch = mkdtempSync(path.join(os.tmpdir(), "sn-webgpu-"));
try {
  const program = path.join(scratch, "sizes.c");
  writeFileSync(
    program,
    `#include <stdio.h>\n#include "dawn/webgpu.h"\nint main(void) {\n${structs
      .map(
        (name) =>
          String.raw`  printf("${name} %zu %zu\n", sizeof(${name}), _Alignof(${name}));`,
      )
      .join("\n")}\n  return 0;\n}\n`,
  );
  const binary = path.join(scratch, "sizes");
  execFileSync("clang", ["-I", include, program, "-o", binary]);
  lines.push("");
  const rows = execFileSync(binary, { encoding: "utf8" }).trim().split("\n");
  for (const row of rows) {
    const [name, size, align] = row.split(" ", 3);
    lines.push(
      `#[cfg(target_pointer_width = "64")]\nconst _: () = assert!(core::mem::size_of::<${name}>() == ${size} && core::mem::align_of::<${name}>() == ${align});`,
    );
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

const target = path.join(root, "crates", "gpu", "src", "ffi.rs");
writeFileSync(target, `${lines.join("\n")}\n`);
execFileSync("rustfmt", ["--edition", "2024", target]);
process.stdout.write(`wrote ${path.relative(root, target)}\n`);

type IdlType = {
  generic: string;
  nullable: boolean;
  union: boolean;
  idlType: string | Array<IdlType>;
  extAttrs: Array<{ name: string }>;
};
type IdlValue = { type: string; value?: unknown } | null;
type IdlMember = {
  type: string;
  name: string;
  idlType: IdlType;
  required?: boolean;
  optional?: boolean;
  variadic?: boolean;
  default?: IdlValue;
  special?: string;
  readonly?: boolean;
  arguments?: Array<IdlMember>;
  extAttrs: Array<{ name: string }>;
};
type IdlNode = {
  type: string;
  name: string;
  target?: string;
  includes?: string;
  inheritance?: string | null;
  idlType?: IdlType;
  members?: Array<IdlMember>;
  values?: Array<{ value: string }>;
};

const oracle = createRequire(
  path.join(root, "tools", "oracle", "package.json"),
);
const { parse: parseIdl } = oracle("webidl2") as {
  parse: (text: string) => Array<IdlNode>;
};
const nodes = parseIdl(
  readFileSync(oracle.resolve("@webref/idl/webgpu.idl"), "utf8"),
);
const named = new Map(
  nodes.filter((node) => node.name !== "").map((node) => [node.name, node]),
);

const NUMBERS = new Set([
  "byte",
  "octet",
  "short",
  "unsigned short",
  "long",
  "unsigned long",
  "long long",
  "unsigned long long",
  "float",
  "unrestricted float",
  "double",
  "unrestricted double",
]);
const STRINGS = new Set(["DOMString", "USVString", "ByteString"]);
const BUFFERS = new Set([
  "AllowSharedBufferSource",
  "BufferSource",
  "ArrayBuffer",
  "Uint32Array",
]);

type Encoded = Array<unknown>;

function encodeType(type: IdlType, extra: Array<string> = []): Encoded {
  const attributes = [
    ...extra,
    ...type.extAttrs.map((attribute) => attribute.name),
  ];
  const inner = ((): Encoded => {
    if (type.union)
      return [
        "u",
        (type.idlType as Array<IdlType>).map((member) => encodeType(member)),
      ];
    if (type.generic === "sequence" || type.generic === "FrozenArray")
      return ["q", encodeType((type.idlType as Array<IdlType>)[0]!)];
    if (type.generic === "record")
      return ["r", encodeType((type.idlType as Array<IdlType>)[1]!)];
    if (type.generic === "Promise") return ["a"];
    const name = type.idlType as string;
    if (NUMBERS.has(name)) {
      const mode = attributes.includes("EnforceRange")
        ? "E"
        : attributes.includes("Clamp")
          ? "C"
          : "";
      return ["n", name, mode];
    }
    if (name === "boolean") return ["b"];
    if (STRINGS.has(name)) return ["s"];
    if (BUFFERS.has(name)) return ["x", name];
    if (name === "undefined") return ["0"];
    if (name === "any" || name === "object") return ["a"];
    if (name === "PredefinedColorSpace") return ["e", name];
    if (name === "CanvasToneMapping") return ["a"];
    const node = named.get(name);
    if (node?.type === "typedef") return encodeType(node.idlType!, attributes);
    if (node?.type === "enum") return ["e", name];
    if (node?.type === "dictionary") return ["d", name];
    return ["i", name];
  })();
  return type.nullable ? ["?", inner] : inner;
}

function encodeDefault(value: IdlValue | undefined): unknown {
  if (value == null) return undefined;
  if (value.type === "number") return Number(value.value);
  if (value.type === "sequence") return [];
  if (value.type === "dictionary") return {};
  if (value.type === "null") return null;
  return value.value;
}

function dictionaryMembers(name: string): Array<Encoded> {
  const node = named.get(name);
  if (node == null) return [];
  const own = (node.members ?? [])
    .filter((member) => member.type === "field")
    .toSorted((a, b) => Number(a.name > b.name) - Number(a.name < b.name))
    .map((member) => {
      const fallback = encodeDefault(member.default);
      return [
        member.name,
        encodeType(member.idlType),
        member.required === true ? 1 : 0,
        ...(fallback === undefined ? [] : [fallback]),
      ];
    });
  return [
    ...(node.inheritance == null ? [] : dictionaryMembers(node.inheritance)),
    ...own,
  ];
}

function cEnum(name: string): Map<string, number> {
  const values = new Map<string, number>();
  const found = new RegExp(
    String.raw`^typedef enum W${name} \{\n([\s\S]*?)\n\}`,
    "m",
  ).exec(header);
  const matches =
    found?.[1]?.matchAll(
      new RegExp(String.raw`^\s+W${name}_(\w+) = (0x[0-9A-Fa-f]+),?$`, "gm"),
    ) ?? [];
  for (const value of matches)
    values.set(value[1]!.replaceAll("_", "").toLowerCase(), Number(value[2]));
  return values;
}

const enums: Record<string, Record<string, number>> = {};
for (const node of nodes) {
  if (node.type !== "enum") continue;
  const values = cEnum(node.name);
  enums[node.name] = Object.fromEntries(
    (node.values ?? []).map(({ value }, index) => [
      value,
      values.size === 0
        ? index
        : (values.get(value.replaceAll("-", "").toLowerCase()) ??
          (() => {
            throw new Error(`no C value for ${node.name} "${value}"`);
          })()),
    ]),
  );
}

enums.PredefinedColorSpace = { srgb: 0, "display-p3": 1 };

const WGSL_FEATURES = [
  "readonly_and_readwrite_storage_textures",
  "packed_4x8_integer_dot_product",
  "unrestricted_pointer_parameters",
  "pointer_composite_access",
  "uniform_buffer_standard_layout",
  "subgroup_id",
  "texture_and_sampler_let",
  "subgroup_uniformity",
  "texture_formats_tier1",
  "linear_indexing",
  "immediate_address_space",
  "buffer_view",
  "swizzle_assignment",
];
const wgslValues = cEnum("GPUWGSLLanguageFeatureName");
enums.WGSLLanguageFeatureName = Object.fromEntries(
  WGSL_FEATURES.flatMap((name) => {
    const value = wgslValues.get(name.replaceAll("_", ""));
    return value == null ? [] : [[name, value]];
  }),
);

const dictionaries: Record<string, Array<Encoded>> = {};
for (const node of nodes)
  if (node.type === "dictionary")
    dictionaries[node.name] = dictionaryMembers(node.name);

const mixins = new Map<string, Array<string>>();
for (const node of nodes)
  if (node.type === "includes")
    mixins.set(node.target!, [
      ...(mixins.get(node.target!) ?? []),
      node.includes!,
    ]);

const operations: Record<string, Record<string, Array<Encoded>>> = {};
for (const node of nodes) {
  if (node.type !== "interface" || node.name === "GPUCanvasContext") continue;
  const members = [
    ...(node.members ?? []),
    ...nodes
      .filter(
        (other) =>
          other.type === "interface" &&
          other.name === node.name &&
          other !== node,
      )
      .flatMap((other) => other.members ?? []),
    ...(mixins.get(node.name) ?? []).flatMap(
      (mixin) => named.get(mixin)?.members ?? [],
    ),
  ];
  const counts = new Map<string, number>();
  for (const member of members)
    if (member.type === "operation")
      counts.set(member.name, (counts.get(member.name) ?? 0) + 1);
  for (const member of members) {
    if (member.type !== "operation" || counts.get(member.name) !== 1) continue;
    (operations[node.name] ??= {})[member.name] = (member.arguments ?? []).map(
      (argument) => {
        const fallback = encodeDefault(argument.default);
        return [
          encodeType(argument.idlType),
          argument.optional === true ? 1 : 0,
          ...(fallback === undefined ? [] : [fallback]),
        ];
      },
    );
  }
}

const limits = (named.get("GPUSupportedLimits")?.members ?? []).map(
  (member) => member.name,
);

const idlTarget = path.join(
  root,
  "packages",
  "core",
  "src",
  "web",
  "parts",
  "webgpu",
  "idl.ts",
);
writeFileSync(
  idlTarget,
  [
    "export type IdlType = ReadonlyArray<unknown>;",
    "export type IdlMember = readonly [name: string, type: IdlType, required: number, fallback?: unknown];",
    "export type IdlArgument = readonly [type: IdlType, optional: number, fallback?: unknown];",
    "",
    `export const ENUMS: Record<string, Record<string, number>> = ${JSON.stringify(enums)};`,
    "",
    `export const DICTIONARIES: Record<string, ReadonlyArray<IdlMember>> = ${JSON.stringify(dictionaries)};`,
    "",
    `export const OPERATIONS: Record<string, Record<string, ReadonlyArray<IdlArgument>>> = ${JSON.stringify(operations)};`,
    "",
    `export const LIMITS: ReadonlyArray<string> = ${JSON.stringify(limits)};`,
    "",
  ].join("\n"),
);
process.stdout.write(`wrote ${path.relative(root, idlTarget)}\n`);
