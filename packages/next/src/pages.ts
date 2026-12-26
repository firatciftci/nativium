import type { ESTree } from "vite";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseSync, Visitor } from "vite";

const REACT = "react-dom/client";
const HYDRATE = "hydrateRoot";

function pageFile(root: string, name: string): string | null {
  for (const folder of ["pages", "src/pages"]) {
    const directory = path.join(root, folder);
    if (!existsSync(directory)) continue;
    const file = readdirSync(directory).find(
      (entry) => path.parse(entry).name === name && !entry.endsWith(".d.ts"),
    );
    if (file != null) return path.join(directory, file);
  }
  return null;
}

export function failurePage(root: string): string {
  return pageFile(root, "500") == null ? "/_error" : "/500";
}

function isModuleScript({
  name,
  attributes,
}: ESTree.JSXOpeningElement): boolean {
  return (
    name.type === "JSXIdentifier" &&
    name.name === "script" &&
    attributes.some(
      (attribute) =>
        attribute.type === "JSXAttribute" &&
        attribute.name.name === "type" &&
        attribute.value?.type === "Literal" &&
        attribute.value.value === "module",
    )
  );
}

export function documentWarning(root: string): string | null {
  const file = pageFile(root, "_document");
  if (file == null) return null;
  const elements: Array<ESTree.JSXOpeningElement> = [];
  new Visitor({
    JSXOpeningElement(element) {
      elements.push(element);
    },
  }).visit(
    parseSync(file, readFileSync(file, "utf8"), { lang: "tsx" }).program,
  );
  return elements.some((element) => isModuleScript(element))
    ? `${path.relative(root, file)} has a <script type="module">, which doesn't run on iOS and Android. Import its code in pages/_app instead.`
    : null;
}

export function withRoot(code: string, replacement: string): string | null {
  const { program, module } = parseSync("entry.js", code);
  const found = module.staticImports.find(
    ({ moduleRequest }) => moduleRequest.value === REACT,
  );
  const [entry, ...others] = found?.entries ?? [];
  if (found == null || entry?.importName.name !== HYDRATE || others.length > 0)
    return null;
  const calls = new Set<string>();
  new Visitor({
    CallExpression({ callee }) {
      if (callee.type === "Identifier") calls.add(callee.name);
    },
  }).visit(program);
  if (!calls.has(entry.localName.value)) return null;
  const { start, end } = found.moduleRequest;
  return code.slice(0, start) + JSON.stringify(replacement) + code.slice(end);
}
