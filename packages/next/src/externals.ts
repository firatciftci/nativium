import { readFileSync } from "node:fs";
import path from "node:path";
import { parseSync } from "vite";

const NEXT = /^next(?:\/|$)/;
const NEXT_REQUIRE = /\brequire\(\s*["']next\//;
const SCRIPT = /\.[cm]?jsx?$/;

type Resolve = (id: string, importer: string) => Promise<string | null>;

function importsOf(file: string): Array<string> {
  const code = readFileSync(file, "utf8");
  const { staticImports, staticExports, dynamicImports } = parseSync(
    file,
    code,
  ).module;
  const ids = staticImports.map(({ moduleRequest }) => moduleRequest.value);
  for (const { entries } of staticExports)
    for (const { moduleRequest } of entries)
      if (moduleRequest != null) ids.push(moduleRequest.value);
  for (const { moduleRequest } of dynamicImports) {
    const text = code.slice(moduleRequest.start, moduleRequest.end);
    const literal = /^(["'`])([^"'`$]+)\1$/.exec(text)?.[2];
    if (literal != null) ids.push(literal);
  }
  if (NEXT_REQUIRE.test(code)) ids.push("next");
  return ids;
}

export async function hasNextImport(
  entry: string,
  resolve: Resolve,
): Promise<boolean> {
  const seen = new Set([entry]);
  let files = [entry];
  while (files.length > 0) {
    const found: Array<Promise<string | null>> = [];
    for (const file of files) {
      if (!path.isAbsolute(file) || !SCRIPT.test(file)) continue;
      const ids = importsOf(file);
      if (ids.some((id) => NEXT.test(id))) return true;
      found.push(...ids.map(async (id) => resolve(id, file)));
    }
    files = [];
    const reached = await Promise.all(found);
    for (const file of reached) {
      if (file == null || seen.has(file)) continue;
      seen.add(file);
      files.push(file);
    }
  }
  return false;
}
