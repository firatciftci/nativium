import { binding } from "@nativium/core/internal/binding";
import { Buffer } from "node:buffer";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { write } from "./hosts.ts";

type Precompile = (
  bytes: Uint8Array,
  triple?: string,
) => { key: string; name: string; code: Uint8Array } | null;

const INLINE = /(?:AGFzbQ|H4sI)[A-Za-z0-9+/]+={0,2}/g;

const MAGIC = Buffer.from([0, 0x61, 0x73, 0x6d]);

function inline(text: string): Uint8Array | null {
  const bytes = Buffer.from(text, "base64");
  if (!text.startsWith("H4sI")) return bytes;
  try {
    const inflated = gunzipSync(bytes);
    return inflated.subarray(0, 4).equals(MAGIC) ? inflated : null;
  } catch {
    return null;
  }
}

function modules(bundle: string): Array<Uint8Array> {
  const found: Array<Uint8Array> = [];
  const entries = readdirSync(bundle, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    if (entry.name.endsWith(".wasm")) found.push(readFileSync(file));
    else if (/\.m?js$/.test(entry.name))
      for (const [text] of readFileSync(file, "utf8").matchAll(INLINE)) {
        const bytes = inline(text);
        if (bytes != null) found.push(bytes);
      }
  }
  return found;
}

export function precompileWasm(bundle: string, target: string): Array<string> {
  const precompile = Reflect.get(binding as object, "wasmPrecompile") as
    | Precompile
    | undefined;
  if (precompile == null) return [];
  const names = new Set<string>();
  for (const bytes of modules(bundle)) {
    const precompiled = precompile(bytes);
    if (precompiled == null || names.has(precompiled.name)) continue;
    names.add(precompiled.name);
    write(
      path.join(target, "__nativium", "precompiled", precompiled.name),
      precompiled.code,
    );
  }
  return [...names].toSorted((a, b) => a.localeCompare(b));
}

export function precompileAndroidWasm(bundle: string, target: string): void {
  const precompile = Reflect.get(binding as object, "wasmPrecompileNative") as
    | Precompile
    | undefined;
  if (precompile == null) return;
  const keys = new Set<string>();
  for (const bytes of modules(bundle)) {
    const precompiled = precompile(bytes, "aarch64-linux-android");
    if (precompiled == null || keys.has(precompiled.key)) continue;
    keys.add(precompiled.key);
    write(
      path.join(
        target,
        "__nativium",
        "precompiled",
        "aarch64",
        precompiled.name,
      ),
      precompiled.code,
    );
  }
}

export function embedNativeWasm(
  bundle: string,
  project: string,
  triple: string,
): Array<string> {
  rmSync(path.join(project, "wasm"), { force: true, recursive: true });
  const precompile = Reflect.get(binding as object, "wasmPrecompileNative") as
    | Precompile
    | undefined;
  if (precompile == null) return [];
  const code: Array<string> = [
    ".section __TEXT,__wasm,regular,pure_instructions+no_dead_strip",
  ];
  const table: Array<string> = [];
  const keys = new Set<string>();
  for (const bytes of modules(bundle)) {
    const precompiled = precompile(bytes, triple);
    if (precompiled == null || keys.has(precompiled.key)) continue;
    keys.add(precompiled.key);
    const file = path.join(project, "wasm", `${precompiled.key}.cwasm`);
    write(file, precompiled.code);
    const label = `Lwasm${keys.size}`;
    code.push(".p2align 14", `${label}:`, `.incbin ${JSON.stringify(file)}`);
    table.push(
      `.quad ${label}`,
      `.quad ${precompiled.code.length}`,
      `.ascii "${precompiled.key}"`,
    );
  }
  if (keys.size === 0) return [];
  write(
    path.join(project, "wasm", "code.s"),
    [
      ...code,
      ".section __DATA,__wasmtable,regular,no_dead_strip",
      ".p2align 3",
      `.quad ${keys.size}`,
      ...table,
      "",
    ].join("\n"),
  );
  return [...keys].toSorted((a, b) => a.localeCompare(b));
}
