import { binding } from "@nativium/core/internal/binding";
import { Buffer } from "node:buffer";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { write } from "./hosts.ts";

type Precompile = (
  bytes: Uint8Array,
) => { key: string; code: Uint8Array } | null;

const INLINE = /AGFzbQ[A-Za-z0-9+/]+={0,2}/g;

function modules(bundle: string): Array<Uint8Array> {
  const found: Array<Uint8Array> = [];
  const entries = readdirSync(bundle, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    if (entry.name.endsWith(".wasm")) found.push(readFileSync(file));
    else if (/\.m?js$/.test(entry.name))
      for (const [text] of readFileSync(file, "utf8").matchAll(INLINE))
        found.push(Buffer.from(text, "base64"));
  }
  return found;
}

export function precompileWasm(bundle: string, target: string): Array<string> {
  const precompile = Reflect.get(binding as object, "wasmPrecompile") as
    | Precompile
    | undefined;
  if (precompile == null) return [];
  const keys = new Set<string>();
  for (const bytes of modules(bundle)) {
    const precompiled = precompile(bytes);
    if (precompiled == null || keys.has(precompiled.key)) continue;
    keys.add(precompiled.key);
    write(
      path.join(target, "__nativium", "precompiled", precompiled.key),
      precompiled.code,
    );
  }
  return [...keys].toSorted((a, b) => a.localeCompare(b));
}
