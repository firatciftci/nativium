import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";

type Kind =
  | "u32"
  | "i32"
  | "f32"
  | "bool"
  | "isize"
  | "u64"
  | "sync"
  | "bytes"
  | "string"
  | "strings";

type Param = { name: string; kind: Kind; element: number };
type Returned = "void" | "u32" | "i32" | "bool" | "sync" | "string";
type Entry = {
  gl: string;
  name: string;
  params: Array<Param>;
  ret: Returned;
  robust?: Entry;
};

const ELEMENTS: Record<string, number> = {
  GLboolean: 1,
  GLchar: 1,
  GLubyte: 1,
  void: 1,
  GLint64: 8,
  GLuint64: 8,
};

function elementOf(type: string): number {
  const compact = type
    .replaceAll(/\s+/g, " ")
    .replace(/^const /, "")
    .trim();
  if ((compact.match(/\*/g) ?? []).length > 1) return 8;
  return ELEMENTS[compact.replace(/\s*\*$/, "")] ?? 4;
}

const root = path.resolve(import.meta.dirname, "..", "..");
const SKIP = new Set([
  "glMapBufferRange",
  "glUnmapBuffer",
  "glFlushMappedBufferRange",
  "glGetBufferPointerv",
  "glProgramBinary",
  "glGetProgramBinary",
  "glProgramParameteri",
  "glShaderBinary",
  "glReleaseShaderCompiler",
  "glGetString",
  "glGetStringi",
  "glShaderSource",
]);

const SCALARS: Record<string, Kind> = {
  GLenum: "u32",
  GLuint: "u32",
  GLbitfield: "u32",
  GLint: "i32",
  GLsizei: "i32",
  GLfloat: "f32",
  GLboolean: "bool",
  GLintptr: "isize",
  GLsizeiptr: "isize",
  GLuint64: "u64",
  GLsync: "sync",
};

const RETURNS: Record<string, Returned> = {
  void: "void",
  GLenum: "u32",
  GLuint: "u32",
  GLint: "i32",
  GLboolean: "bool",
  GLsync: "sync",
};

function kindOf(type: string): Kind {
  const compact = type.replaceAll(/\s+/g, " ").trim();
  if (/const GLchar ?\*const ?\*/.test(compact)) return "strings";
  if (/^const GLchar ?\*$/.test(compact)) return "string";
  if (compact.includes("*")) return "bytes";
  const scalar = SCALARS[compact];
  if (scalar == null) throw new Error(`unknown GL type ${type}`);
  return scalar;
}

function parse(): Array<Entry> {
  const entries: Array<Entry> = [];
  const robust = new Map<string, Entry>();
  const source = readFileSync(
    path.join(root, "scripts", "gpu", "gl-functions.txt"),
    "utf8",
  );
  for (const line of source.split("\n")) {
    const match = /^(\S.*?)\b(gl\w+)\((.*)\);$/.exec(line.trim());
    if (match == null) continue;
    const [, retType = "", gl = "", list = ""] = match;
    if (SKIP.has(gl)) continue;
    const ret = RETURNS[retType.trim()];
    if (ret == null) throw new Error(`unknown return type ${retType}`);
    const params: Array<Param> = [];
    for (const raw of list.split(",")) {
      const text = raw.trim();
      if (text === "void" || text === "") continue;
      const named = /^(.*\W)?(\w+)\s*(\[\])?$/.exec(text);
      if (named == null) throw new Error(`bad parameter ${text} in ${gl}`);
      const [, type = "", name = "", array] = named;
      params.push({
        name: name === "type" ? "kind" : name === "ref" ? "reference" : name,
        kind: kindOf(array == null ? type : `${type}*`),
        element: elementOf(type),
      });
    }
    const entry = {
      gl,
      name: gl.slice(2, 3).toLowerCase() + gl.slice(3),
      params,
      ret,
    };
    if (gl.endsWith("RobustANGLE"))
      robust.set(gl.slice(0, -"RobustANGLE".length), entry);
    else entries.push(entry);
  }
  for (const entry of entries) {
    const twin = robust.get(entry.gl);
    if (twin != null) entry.robust = twin;
  }
  return entries.toSorted((a, b) => a.name.localeCompare(b.name));
}

function snake(name: string): string {
  return name
    .replaceAll(/([a-z])([A-Z])/g, "$1_$2")
    .replaceAll(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replaceAll(/([a-z])(\d)/gi, "$1_$2")
    .toLowerCase();
}

const RUST_SCALAR: Record<
  Exclude<Kind, "bytes" | "string" | "strings">,
  string
> = {
  u32: "u32",
  i32: "i32",
  f32: "f32",
  bool: "u8",
  isize: "isize",
  u64: "u64",
  sync: "u32",
};

const RUST_RETURN: Record<Returned, string> = {
  void: "()",
  u32: "u32",
  i32: "i32",
  bool: "u8",
  sync: "*const c_void",
  string: "*const u8",
};

function rawRust(param: Param): string {
  if (param.kind === "bytes") return "*mut c_void";
  if (param.kind === "string") return "*const c_char";
  if (param.kind === "strings") return "*const *const c_char";
  if (param.kind === "sync") return "*const c_void";
  return RUST_SCALAR[param.kind];
}

function abiParams(param: Param): Array<string> {
  if (param.kind === "bytes")
    return [
      `${snake(param.name)}: *mut c_void`,
      `${snake(param.name)}_len: usize`,
    ];
  if (param.kind === "string") return [`${snake(param.name)}: *const c_char`];
  if (param.kind === "strings")
    return [
      `${snake(param.name)}: *const c_char`,
      `${snake(param.name)}_len: usize`,
    ];
  return [`${snake(param.name)}: ${RUST_SCALAR[param.kind]}`];
}

function abiReturn(ret: Returned): string {
  if (ret === "void") return "";
  if (ret === "sync") return " -> u32";
  return ` -> ${RUST_RETURN[ret]}`;
}

function field(name: string, gl: string, type: string): string {
  return `                ${name}: core::mem::transmute::<*const c_void, ${type}>(nonnull(get(c"${gl}"))?),`;
}

function rustApi(entries: Array<Entry>): string {
  const lines = [
    "use core::ffi::{c_char, c_void, CStr};",
    "",
    "pub struct Api {",
  ];
  const loaded = entries.map((entry) => entry.robust ?? entry);
  for (const entry of loaded) {
    const params = entry.params.map((param) => rawRust(param)).join(", ");
    const ret = entry.ret === "void" ? "" : ` -> ${RUST_RETURN[entry.ret]}`;
    lines.push(
      `    pub ${snake(entry.name)}: unsafe extern "C" fn(${params})${ret},`,
    );
  }
  lines.push(
    '    pub get_string: unsafe extern "C" fn(u32) -> *const u8,',
    '    pub get_stringi: unsafe extern "C" fn(u32, u32) -> *const u8,',
    '    pub shader_source: unsafe extern "C" fn(u32, i32, *const *const c_char, *const i32),',
    '    pub map_buffer_range: unsafe extern "C" fn(u32, isize, isize, u32) -> *mut c_void,',
    '    pub unmap_buffer: unsafe extern "C" fn(u32) -> u8,',
    "}",
    "",
    "impl Api {",
    "    pub unsafe fn load(get: &dyn Fn(&CStr) -> *const c_void) -> Option<Api> {",
    "        unsafe {",
    "            Some(Api {",
  );
  for (const entry of loaded) {
    const ret = entry.ret === "void" ? "" : ` -> ${RUST_RETURN[entry.ret]}`;
    lines.push(
      field(
        snake(entry.name),
        entry.gl,
        `unsafe extern "C" fn(${entry.params.map((param) => rawRust(param)).join(", ")})${ret}`,
      ),
    );
  }
  lines.push(
    field(
      "get_string",
      "glGetString",
      'unsafe extern "C" fn(u32) -> *const u8',
    ),
    field(
      "get_stringi",
      "glGetStringi",
      'unsafe extern "C" fn(u32, u32) -> *const u8',
    ),
    field(
      "shader_source",
      "glShaderSource",
      'unsafe extern "C" fn(u32, i32, *const *const c_char, *const i32)',
    ),
    field(
      "map_buffer_range",
      "glMapBufferRange",
      'unsafe extern "C" fn(u32, isize, isize, u32) -> *mut c_void',
    ),
    field("unmap_buffer", "glUnmapBuffer", 'unsafe extern "C" fn(u32) -> u8'),
    "            })",
    "        }",
    "    }",
    "}",
    "",
    "fn nonnull(pointer: *const c_void) -> Option<*const c_void> {",
    "    if pointer.is_null() { None } else { Some(pointer) }",
    "}",
    "",
  );
  return lines.join("\n");
}

function rustAbi(entries: Array<Entry>): string {
  const lines = [
    "#![allow(clippy::missing_safety_doc, clippy::too_many_arguments)]",
    "",
    "use core::ffi::{c_char, c_void};",
    "",
    "use crate::{forget_sync, split_strings, store_sync, with_api, with_sync};",
    "",
  ];
  for (const entry of entries) {
    const params = [
      "ctx: u32",
      ...entry.params.flatMap((param) => abiParams(param)),
    ].join(", ");
    lines.push(
      "#[unsafe(no_mangle)]",
      `pub unsafe extern "C" fn sn_gl_${snake(entry.name)}(${params})${abiReturn(entry.ret)} {`,
    );
    if (entry.gl === "glReadPixels") {
      lines.push(
        "    with_api(ctx, (), |api| crate::read_pixels(ctx, api, [x, y, width, height], format, kind, pixels, pixels_len))",
        "}",
        "",
      );
      continue;
    }
    const prelude: Array<string> = [];
    const args: Array<string> = [];
    const data = entry.params.findLast((param) => param.kind === "bytes");
    const twin = entry.robust;
    if (twin != null && data != null) {
      const own = new Set(entry.params.map((param) => param.name));
      const name = snake(data.name);
      for (const param of twin.params) {
        if (own.has(param.name)) args.push(snake(param.name));
        else if (param.kind === "bytes") {
          prelude.push(`    let mut ${snake(param.name)} = 0i32;`);
          args.push(`(&raw mut ${snake(param.name)}).cast()`);
        } else if (param.name === "paramCount")
          args.push(
            data.element === 1
              ? `${name}_len.min(i32::MAX as usize) as i32`
              : `(${name}_len / ${data.element}).min(i32::MAX as usize) as i32`,
          );
        else args.push(`${name}_len.min(i32::MAX as usize) as i32`);
      }
      const used = new Set(twin.params.map((param) => param.name));
      for (const param of entry.params) {
        if (param !== data && param.kind === "bytes")
          prelude.push(`    let _ = ${snake(param.name)}_len;`);
        if (!used.has(param.name))
          prelude.push(`    let _ = ${snake(param.name)};`);
      }
      lines.push(...prelude);
      const call = `unsafe { (api.${snake(twin.name)})(${args.join(", ")}) }`;
      const fallback = entry.ret === "void" ? "()" : "0";
      lines.push(`    with_api(ctx, ${fallback}, |api| ${call})`, "}", "");
      continue;
    }
    for (const param of entry.params) {
      const name = snake(param.name);
      if (param.kind === "bytes") {
        lines.push(`    let _ = ${name}_len;`);
        args.push(name);
      } else if (param.kind === "strings") {
        prelude.push(
          `    let ${name}_list = unsafe { split_strings(${name}, ${name}_len) };`,
        );
        args.push(`${name}_list.pointers.as_ptr()`);
      } else if (param.kind === "sync") {
        if (entry.gl === "glDeleteSync")
          prelude.push(`    let ${name}_id = ${name};`);
        prelude.push(`    let ${name} = with_sync(ctx, ${name});`);
        args.push(name);
      } else args.push(name);
    }
    lines.push(...prelude);
    const call = `unsafe { (api.${snake(entry.name)})(${args.join(", ")}) }`;
    if (entry.gl === "glDeleteSync")
      lines.push(
        `    with_api(ctx, (), |api| ${call});`,
        "    forget_sync(ctx, sync_id);",
      );
    else if (entry.ret === "sync")
      lines.push(
        `    let made = with_api(ctx, core::ptr::null(), |api| ${call});`,
        "    store_sync(ctx, made)",
      );
    else {
      const fallback =
        entry.ret === "void"
          ? "()"
          : entry.ret === "string"
            ? "core::ptr::null()"
            : "0";
      lines.push(`    with_api(ctx, ${fallback}, |api| ${call})`);
    }
    lines.push("}", "");
  }
  return lines.join("\n");
}

function cppType(kind: Kind): string {
  if (kind === "f32") return "float";
  if (kind === "i32") return "int32_t";
  if (kind === "bool") return "uint8_t";
  if (kind === "isize") return "intptr_t";
  if (kind === "u64") return "uint64_t";
  return "uint32_t";
}

const CONTEXT_ABI = [
  "uint8_t sn_gl_init(const char *egl, const char *gles, uint32_t platform);",
  "uint32_t sn_gl_create(uint32_t version, uint32_t flags, int32_t width, int32_t height);",
  "void sn_gl_destroy(uint32_t ctx);",
  "uint32_t sn_gl_resize(uint32_t ctx, int32_t width, int32_t height, uint32_t format);",
  "uint32_t sn_gl_resolve(uint32_t ctx);",
  "uint8_t sn_gl_present(uint32_t ctx, uint32_t canvas);",
  "void sn_gl_clear_drawing_buffer(uint32_t ctx);",
  "void sn_gl_set_window(uint32_t canvas, void *window);",
  "uint8_t sn_gl_read(uint32_t ctx, void *out, size_t len);",
  "const uint8_t *sn_gl_get_string(uint32_t ctx, uint32_t name, int32_t index, size_t *len);",
  "void sn_gl_shader_source(uint32_t ctx, uint32_t shader, const char *source, size_t len);",
  "uint8_t sn_gl_get_buffer_sub_data(uint32_t ctx, uint32_t target, intptr_t offset, void *out, size_t len);",
];

function cppHeader(entries: Array<Entry>): string {
  const lines = [
    "#pragma once",
    "#include <stddef.h>",
    "#include <stdint.h>",
    "",
    "#ifdef __cplusplus",
    'extern "C" {',
    "#endif",
    "",
  ];
  for (const entry of entries) {
    const params = ["uint32_t ctx"];
    for (const param of entry.params) {
      const name = snake(param.name);
      if (param.kind === "bytes")
        params.push(`void *${name}`, `size_t ${name}_len`);
      else if (param.kind === "string") params.push(`const char *${name}`);
      else if (param.kind === "strings")
        params.push(`const char *${name}`, `size_t ${name}_len`);
      else params.push(`${cppType(param.kind)} ${name}`);
    }
    const ret =
      entry.ret === "void"
        ? "void"
        : entry.ret === "string"
          ? "const uint8_t *"
          : entry.ret === "sync"
            ? "uint32_t"
            : cppType(entry.ret);
    lines.push(`${ret} sn_gl_${snake(entry.name)}(${params.join(", ")});`);
  }
  lines.push(...CONTEXT_ABI, "", "#ifdef __cplusplus", "}", "#endif", "");
  return lines.join("\n");
}

function cppGlue(entries: Array<Entry>): string {
  const lines = [
    '#include "nativium_gl_glue.hpp"',
    '#include "nativium_gl_abi.h"',
    "",
    "namespace nativium::gl {",
    "",
    "void installGenerated(jsi::Runtime &rt, jsi::Object &target) {",
  ];
  for (const entry of entries) {
    let arity = 1;
    for (const param of entry.params) arity += param.kind === "bytes" ? 3 : 1;
    lines.push(
      `  define(rt, target, "${entry.name}", ${arity}, [](jsi::Runtime &rt, const jsi::Value *args, size_t count) -> jsi::Value {`,
      `    auto ctx = number<uint32_t>(rt, args, count, 0);`,
    );
    const call: Array<string> = ["ctx"];
    let index = 1;
    for (const param of entry.params) {
      const name = `${snake(param.name)}_`;
      if (param.kind === "bytes") {
        lines.push(`    auto ${name} = bytes(rt, args, count, ${index});`);
        call.push(`${name}.data`, `${name}.size`);
        index += 3;
      } else if (param.kind === "string") {
        lines.push(`    auto ${name} = text(rt, args, count, ${index});`);
        call.push(`${name}.c_str()`);
        index += 1;
      } else if (param.kind === "strings") {
        lines.push(`    auto ${name} = text(rt, args, count, ${index});`);
        call.push(`${name}.data()`, `${name}.size()`);
        index += 1;
      } else if (param.kind === "bool") {
        call.push(`static_cast<uint8_t>(flag(rt, args, count, ${index}))`);
        index += 1;
      } else {
        call.push(`number<${cppType(param.kind)}>(rt, args, count, ${index})`);
        index += 1;
      }
    }
    const invoke = `sn_gl_${snake(entry.name)}(${call.join(", ")})`;
    if (entry.ret === "void")
      lines.push(`    ${invoke};`, "    return jsi::Value::undefined();");
    else if (entry.ret === "bool")
      lines.push(`    return jsi::Value(${invoke} != 0);`);
    else lines.push(`    return jsi::Value(static_cast<double>(${invoke}));`);
    lines.push("  });");
  }
  lines.push("}", "", "}", "");
  return lines.join("\n");
}

const NAPI_TYPE: Record<
  Exclude<Kind, "bytes" | "string" | "strings">,
  string
> = {
  u32: "u32",
  i32: "i32",
  f32: "f64",
  bool: "bool",
  isize: "f64",
  u64: "f64",
  sync: "u32",
};

function napiGlue(entries: Array<Entry>): string {
  const lines = [
    "#![allow(clippy::too_many_arguments)]",
    "",
    "use napi::bindgen_prelude::*;",
    "use napi_derive::napi;",
    "use nativium_gl::abi::*;",
    "",
    "use crate::{bytes, strings};",
    "",
  ];
  for (const entry of entries) {
    const params = ["ctx: u32"];
    const call = ["ctx"];
    const prelude: Array<string> = [];
    for (const param of entry.params) {
      const name = snake(param.name);
      if (param.kind === "bytes") {
        params.push(
          `${name}: Option<ArrayBuffer>`,
          `${name}_offset: f64`,
          `${name}_length: f64`,
        );
        prelude.push(
          `    let (${name}_ptr, ${name}_len) = bytes(${name}, ${name}_offset, ${name}_length)?;`,
        );
        call.push(`${name}_ptr`, `${name}_len`);
      } else if (param.kind === "string") {
        params.push(`${name}: String`);
        prelude.push(
          `    let ${name} = std::ffi::CString::new(${name}).unwrap_or_default();`,
        );
        call.push(`${name}.as_ptr()`);
      } else if (param.kind === "strings") {
        params.push(`${name}: String`);
        prelude.push(`    let ${name} = strings(${name});`);
        call.push(`${name}.as_ptr().cast()`, `${name}.len()`);
      } else {
        params.push(`${name}: ${NAPI_TYPE[param.kind]}`);
        if (param.kind === "bool") call.push(`u8::from(${name})`);
        else if (param.kind === "f32") call.push(`${name} as f32`);
        else if (param.kind === "isize") call.push(`${name} as isize`);
        else if (param.kind === "u64") call.push(`${name} as u64`);
        else call.push(name);
      }
    }
    const ret =
      entry.ret === "void"
        ? "()"
        : entry.ret === "bool"
          ? "bool"
          : entry.ret === "i32"
            ? "i32"
            : "u32";
    lines.push(
      `#[napi(js_name = "${entry.name}")]`,
      `pub fn ${snake(entry.name)}(${params.join(", ")}) -> Result<${ret}> {`,
      ...prelude,
    );
    const invoke = `unsafe { sn_gl_${snake(entry.name)}(${call.join(", ")}) }`;
    if (entry.ret === "bool") lines.push(`    Ok(${invoke} != 0)`);
    else if (entry.ret === "void") lines.push(`    ${invoke};`, "    Ok(())");
    else lines.push(`    Ok(${invoke})`);
    lines.push("}", "");
  }
  return lines.join("\n");
}

function tsKind(kind: Kind): Array<string> {
  if (kind === "bytes") return ["ArrayBuffer | null", "number", "number"];
  if (kind === "string" || kind === "strings") return ["string"];
  if (kind === "bool") return ["boolean"];
  return ["number"];
}

function typescript(entries: Array<Entry>): string {
  const lines = ["export interface GLNative {"];
  for (const entry of entries) {
    const params = ["ctx: number"];
    for (const param of entry.params) {
      const types = tsKind(param.kind);
      const name = param.name;
      if (types.length === 3)
        params.push(
          `${name}: ${types[0] ?? ""}`,
          `${name}Offset: number`,
          `${name}Length: number`,
        );
      else params.push(`${name}: ${types[0] ?? ""}`);
    }
    const ret =
      entry.ret === "void"
        ? "void"
        : entry.ret === "bool"
          ? "boolean"
          : "number";
    lines.push(`  ${entry.name}(${params.join(", ")}): ${ret};`);
  }
  lines.push("}", "");
  return lines.join("\n");
}

type IdlType = {
  idlType: string | Array<IdlType>;
  nullable: boolean;
  union: boolean;
  generic: string;
};
type IdlArgument = {
  name: string;
  optional: boolean;
  idlType: IdlType;
  default?: { value?: unknown } | null;
};
type IdlMember = {
  type: string;
  name?: string;
  value?: { value?: string };
  arguments?: Array<IdlArgument>;
};
type IdlNode = { type: string; name?: string; members?: Array<IdlMember> };

const CODES: Record<string, string> = {
  GLenum: "u",
  GLuint: "u",
  GLbitfield: "u",
  "unsigned long": "u",
  GLint: "i",
  GLsizei: "i",
  GLintptr: "l",
  GLsizeiptr: "l",
  GLint64: "l",
  "unsigned long long": "l",
  GLuint64: "l",
  GLfloat: "f",
  GLclampf: "f",
  GLboolean: "b",
  DOMString: "s",
};

function argumentCode(argument: IdlArgument): string {
  const type = argument.idlType;
  if (type.union || type.generic !== "" || typeof type.idlType !== "string")
    return "*";
  const code = CODES[type.idlType];
  if (code != null) return argument.optional ? `${code}?` : code;
  if (type.idlType.startsWith("WebGL"))
    return `${type.nullable ? "o" : "O"}${type.idlType}`;
  return "*";
}

function signatures(nodes: Array<IdlNode>, mixins: Array<string>): string {
  const found = new Map<string, Array<Array<IdlArgument>>>();
  for (const node of nodes) {
    if (node.name == null || !mixins.includes(node.name)) continue;
    const members = node.members ?? [];
    for (const member of members) {
      if (member.type !== "operation" || member.name == null) continue;
      const list = found.get(member.name) ?? [];
      list.push(member.arguments ?? []);
      found.set(member.name, list);
    }
  }
  const lines: Array<string> = [];
  for (const [name, overloads] of found) {
    const required = Math.min(
      ...overloads.map((list) => list.filter((item) => !item.optional).length),
    );
    const codes =
      overloads.length > 1
        ? "null"
        : JSON.stringify(
            (overloads[0] ?? [])
              .map((argument) => argumentCode(argument))
              .join(","),
          );
    lines.push(`  ${name}: [${required}, ${codes}],`);
  }
  return `{\n${lines.join("\n")}\n}`;
}

function record(pairs: Array<[string, number]>): string {
  return `{\n${pairs.map(([name, value]) => `  ${name}: ${value < 0 ? value : `0x${value.toString(16).toUpperCase()}`},`).join("\n")}\n}`;
}

function webIdl(): string {
  const oracle = path.join(root, "tools", "oracle", "package.json");
  const load = createRequire(oracle);
  const { parse: parseIdl } = load("webidl2") as {
    parse: (text: string) => Array<IdlNode>;
  };
  const folder = path.join(
    path.dirname(load.resolve("@webref/idl/package.json")),
  );
  const constantsOf = (file: string, name: string): Array<[string, number]> => {
    const found: Array<[string, number]> = [];
    const nodes = parseIdl(readFileSync(path.join(folder, file), "utf8"));
    for (const node of nodes) {
      if (node.name !== name) continue;
      const members = node.members ?? [];
      for (const member of members)
        if (member.type === "const" && member.name != null)
          found.push([member.name, Number(member.value?.value ?? 0)]);
    }
    return found;
  };
  const idl1 = parseIdl(readFileSync(path.join(folder, "webgl1.idl"), "utf8"));
  const idl2 = parseIdl(readFileSync(path.join(folder, "webgl2.idl"), "utf8"));
  const lines = [
    `export const SIGNATURES1: Record<string, [number, string | null]> = ${signatures(idl1, ["WebGLRenderingContextBase", "WebGLRenderingContextOverloads"])};`,
    "",
    `export const SIGNATURES2: Record<string, [number, string | null]> = ${signatures(idl2, ["WebGL2RenderingContextBase", "WebGL2RenderingContextOverloads"])};`,
    "",
    `export const WEBGL1 = ${record(constantsOf("webgl1.idl", "WebGLRenderingContextBase").flatMap((entry) => (entry[0] === "RGBA8" ? [["RGB8", 0x80_51] as [string, number], entry] : [entry])))};`,
    "",
    `export const WEBGL2 = ${record(constantsOf("webgl2.idl", "WebGL2RenderingContextBase"))};`,
    "",
    "export const EXTENSIONS: Record<string, { constants: Record<string, number>; methods: Array<string> }> = {",
  ];
  const files = readdirSync(folder).toSorted((a, b) => a.localeCompare(b));
  for (const file of files) {
    const name = file.replace(/\.idl$/, "");
    if (!/^(?:ANGLE|EXT|KHR|NV|OES|OVR|WEBGL)_/.test(name)) continue;
    const nodes = parseIdl(readFileSync(path.join(folder, file), "utf8"));
    const node = nodes.find(
      (item) => item.type === "interface" && item.name === name,
    );
    if (node == null) continue;
    const constants = (node.members ?? []).filter(
      (member) => member.type === "const",
    );
    const methods = (node.members ?? []).filter(
      (member) => member.type === "operation" && member.name != null,
    );
    lines.push(
      `  ${name}: {`,
      `    constants: { ${constants.map((member) => `${member.name ?? ""}: ${Number(member.value?.value ?? 0)}`).join(", ")} },`,
      `    methods: [${[...new Set(methods.map((member) => JSON.stringify(member.name)))].join(", ")}],`,
      "  },",
    );
  }
  lines.push("};", "");
  return lines.join("\n");
}

const entries = parse();
const outputs: Record<string, string> = {
  "crates/gl/src/api.rs": rustApi(entries),
  "crates/gl/src/abi.rs": rustAbi(entries),
  "crates/gl/include/nativium_gl_abi.h": cppHeader(entries),
  "crates/gl/cpp/gl_glue_generated.cpp": cppGlue(entries),
  "crates/gpu-node/src/gl.rs": napiGlue(entries),
  "packages/core/src/web/parts/webgl/native.ts": typescript(entries),
  "packages/core/src/web/parts/webgl/idl.ts": webIdl(),
};
function formatted(
  command: string,
  args: Array<string>,
  input: string,
  isRetry = false,
): string {
  try {
    return execFileSync(command, args, {
      cwd: root,
      input,
      encoding: "utf8",
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
  } catch (error) {
    const isTimeout = (error as NodeJS.ErrnoException).code === "ETIMEDOUT";
    if (!isTimeout) throw error;
    if (isRetry)
      throw new Error(`${path.basename(command)} timed out twice`, {
        cause: error,
      });
    console.warn(`${path.basename(command)} timed out, retrying once`);
    return formatted(command, args, input, true);
  }
}

function format(file: string, content: string): string {
  if (file.endsWith(".rs"))
    return formatted(
      "rustfmt",
      ["--edition", "2024", "--emit", "stdout"],
      content,
    );
  if (file.endsWith(".ts"))
    return formatted(
      path.join(root, "node_modules", ".bin", "oxfmt"),
      [`--stdin-filepath=${path.join(root, file)}`],
      content,
    );
  return content;
}

const isCheck = process.argv.includes("--check");
const stale: Array<string> = [];
for (const [file, raw] of Object.entries(outputs)) {
  const content = format(file, raw);
  const target = path.join(root, file);
  if (isCheck) {
    let current = "";
    try {
      current = readFileSync(target, "utf8");
    } catch {}
    if (current !== content) stale.push(file);
  } else writeFileSync(target, content);
}
if (stale.length > 0) {
  console.warn(`stale GL glue, run pnpm gpu:generate: ${stale.join(", ")}`);
  process.exitCode = 1;
}
