import type { SourceMapInput } from "@jridgewell/trace-mapping";
import type { CapabilitiesConfig } from "@nativium/core/internal/build";
import type { Plugin, Rolldown } from "vite";
import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";
import {
  FAMILIES,
  SOURCE_ROOT,
  specModule,
} from "@nativium/core/internal/build";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { normalizePath, parseSync } from "vite";

export type Use = { family: string; offset: number };

export type Location = { file: string; line: number; column: number };

export type Capabilities = {
  families: Record<string, Array<Location>>;
  linked: Array<string>;
  specs: Array<string>;
};

const ROOTS = new Set(["window", "globalThis", "self"]);

type Node = { type: string; start: number; [key: string]: unknown };

function isNode(value: unknown): value is Node {
  return (
    typeof value === "object" &&
    value != null &&
    typeof Reflect.get(value, "type") === "string"
  );
}

function pathOf(node: Node): string | null {
  if (node.type === "Identifier") return String(node.name);
  if (node.type !== "MemberExpression" || !isNode(node.object)) return null;
  const head = pathOf(node.object);
  if (head == null) return null;
  const { property } = node;
  if (!isNode(property)) return null;
  const key =
    node.computed === true
      ? property.type === "Literal" && typeof property.value === "string"
        ? property.value
        : null
      : String(property.name);
  if (key == null) return null;
  return ROOTS.has(head) ? key : `${head}.${key}`;
}

const GLOBALS = new Map<string, string>();
const WORKER_FAMILIES = new Map<string, Record<string, Array<Location>>>();
const ELEMENTS = new Map<string, string>();
const CONTEXTS = new Map<string, string>();
const MEMBERS = new Map<string, string>();
const KEYS = new Map<string, string>();
for (const family of FAMILIES) {
  const members = family.members ?? [];
  for (const name of members) MEMBERS.set(name, family.name);
  const keys = family.keys ?? [];
  for (const name of keys) KEYS.set(name, family.name);
  for (const name of family.globals) GLOBALS.set(name, family.name);
  for (const name of family.elements) ELEMENTS.set(name, family.name);
  const contexts = family.contexts ?? [];
  for (const name of contexts) CONTEXTS.set(name, family.name);
}

function contextUse(node: Node): string | null {
  if (node.type !== "CallExpression" || !Array.isArray(node.arguments))
    return null;
  const { callee } = node;
  const [first] = node.arguments as Array<unknown>;
  if (
    !isNode(callee) ||
    callee.type !== "MemberExpression" ||
    callee.computed === true ||
    !isNode(callee.property) ||
    callee.property.name !== "getContext" ||
    !isNode(first)
  )
    return null;
  const quasis = first.type === "TemplateLiteral" ? first.quasis : null;
  const literal =
    Array.isArray(quasis) && quasis.length === 1 && isNode(quasis[0])
      ? quasis[0]
      : first;
  const kind = textOf(literal);
  return kind == null ? null : (CONTEXTS.get(kind) ?? null);
}
const MARKUP = /<([a-z][\w-]*)[\s/>]/g;

function isTagPosition(node: Node, parent: Node | null): boolean {
  if (parent?.type === "CallExpression")
    return Array.isArray(parent.arguments) && parent.arguments[0] === node;
  return (
    parent?.type === "ArrayExpression" &&
    Array.isArray(parent.elements) &&
    parent.elements[0] === node
  );
}

function textOf(node: Node): string | null {
  if (node.type === "Literal")
    return typeof node.value === "string" ? node.value : null;
  if (node.type !== "TemplateElement" || typeof node.value !== "object")
    return null;
  return node.value == null ? null : String(Reflect.get(node.value, "cooked"));
}

function elementUses(node: Node, parent: Node | null): Array<string> {
  const text = textOf(node);
  if (text == null) return [];
  const names = [...text.matchAll(MARKUP)].map((match) => match[1] ?? "");
  if (isTagPosition(node, parent)) names.push(text);
  return names
    .map((name) => ELEMENTS.get(name))
    .filter((family) => family != null);
}

function isOutermost(node: Node, parent: Node | null): boolean {
  if (parent == null) return true;
  if (parent.key === node && parent.computed !== true) return false;
  if (parent.type === "MemberExpression")
    return node.type === "MemberExpression" && parent.object !== node;
  return node.type === "MemberExpression" || node.type === "Identifier";
}

function memberUse(node: Node): string | null {
  if (
    node.type !== "MemberExpression" ||
    node.computed === true ||
    !isNode(node.property)
  )
    return null;
  return MEMBERS.get(String(node.property.name)) ?? null;
}

function keyUse(node: Node): string | null {
  if (
    node.type !== "Property" ||
    node.computed === true ||
    !isNode(node.key) ||
    node.key.type !== "Identifier"
  )
    return null;
  return KEYS.get(String(node.key.name)) ?? null;
}

function globalUse(node: Node, parent: Node | null): string | null {
  if (!isOutermost(node, parent)) return null;
  for (let current = pathOf(node); current != null;) {
    const family = GLOBALS.get(current);
    if (family != null) return family;
    const dot = current.lastIndexOf(".");
    current = dot === -1 ? null : current.slice(0, dot);
  }
  return null;
}

export function scanCapabilities(code: string, file: string): Array<Use> {
  const uses: Array<Use> = [];
  const visit = (value: unknown, parent: Node | null): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, parent);
      return;
    }
    if (!isNode(value)) return;
    const family =
      globalUse(value, parent) ??
      contextUse(value) ??
      memberUse(value) ??
      keyUse(value);
    if (family != null) uses.push({ family, offset: value.start });
    for (const element of elementUses(value, parent))
      uses.push({ family: element, offset: value.start });
    for (const [key, child] of Object.entries(value))
      if (key !== "type") visit(child, value);
  };
  visit(parseSync(file, code).program, null);
  return uses;
}

export const CAPABILITIES_FILE = ".nativium/capabilities.json";

function lineAt(
  code: string,
  offset: number,
): { line: number; column: number } {
  const before = code.slice(0, offset);
  const start = before.lastIndexOf("\n") + 1;
  return { line: before.split("\n").length, column: offset - start };
}

function renderedUses(code: string, file: string): Array<Use> {
  try {
    return scanCapabilities(code, `${file}.js`);
  } catch {
    return [];
  }
}

function renderedFamilies(
  code: string,
  file: string,
): ReadonlySet<string> | null {
  try {
    return new Set(
      scanCapabilities(code, `${file}.js`).map((use) => use.family),
    );
  } catch {
    return null;
  }
}

function familyNames(
  names: Array<string> | undefined,
  key: string,
): Array<string> {
  const known = FAMILIES.map((family) => family.name);
  const unknown = names?.find((name) => !known.includes(name));
  if (unknown != null)
    throw new Error(
      `capabilities.${key} names ${JSON.stringify(unknown)}, which isn't an API family; use one of ${known.join(", ")}`,
    );
  return names ?? [];
}

type Found = Map<string, Array<{ family: string; location: Location }>>;

function bundleCapabilities(
  bundle: Rolldown.OutputBundle,
  found: Found,
): Omit<Capabilities, "linked"> {
  const families: Record<string, Array<Location>> = {};
  const specs = new Set<string>();
  const chunks = Object.values(bundle).filter((item) => item.type === "chunk");
  const modules = chunks.flatMap((chunk) => Object.entries(chunk.modules));
  for (const [id, rendered] of modules) {
    if (rendered.renderedLength === 0) continue;
    const file = id.split("?", 1)[0] ?? id;
    const spec = /\.native\.[jt]s$/.test(file)
      ? specModule(file, readFileSync(file, "utf8"))?.spec
      : null;
    if (spec != null) specs.add(spec.name);
    const uses = found.get(id) ?? [];
    const kept =
      uses.length === 0 ? null : renderedFamilies(rendered.code ?? "", file);
    for (const use of uses)
      if (kept?.has(use.family) ?? true)
        (families[use.family] ??= []).push(use.location);
  }
  return { families, specs: [...specs].toSorted((a, b) => a.localeCompare(b)) };
}

export function capabilitiesPlugin(capabilities: CapabilitiesConfig = {}): {
  plugin: Plugin;
  detected: () => ReadonlySet<string>;
} {
  const include = familyNames(capabilities.include, "include");
  const exclude = new Set(familyNames(capabilities.exclude, "exclude"));
  const found: Found = new Map();
  let root = "";
  let isWorker = false;
  const plugin: Plugin = {
    name: "nativium:capabilities",
    enforce: "post",
    configResolved(config) {
      root = config.root;
      isWorker = config.plugins.some(
        (item) => item.name === "nativium:worker-entry",
      );
    },
    transform(code, id) {
      const file = id.split("?", 1)[0] ?? id;
      found.delete(id);
      if (file.startsWith(SOURCE_ROOT)) return;
      const uses = renderedUses(code, file);
      if (uses.length === 0) return;
      const traced = new TraceMap(
        this.getCombinedSourcemap() as SourceMapInput,
      );
      found.set(
        id,
        uses.map(({ family, offset }) => {
          const generated = lineAt(code, offset);
          const original = originalPositionFor(traced, generated);
          return {
            family,
            location: {
              file: normalizePath(path.relative(root, file)),
              line: original.line ?? generated.line,
              column: original.column ?? generated.column,
            },
          };
        }),
      );
    },
    generateBundle(_, bundle) {
      const { families, specs } = bundleCapabilities(bundle, found);
      const fromWorkers = WORKER_FAMILIES.get(root) ?? {};
      if (isWorker) {
        for (const [family, locations] of Object.entries(families))
          (fromWorkers[family] ??= []).push(...locations);
        WORKER_FAMILIES.set(root, fromWorkers);
        return;
      }
      WORKER_FAMILIES.delete(root);
      for (const [family, locations] of Object.entries(fromWorkers))
        (families[family] ??= []).push(...locations);
      const manifest: Capabilities = {
        families,
        linked: [...new Set([...Object.keys(families), ...include])]
          .filter((name) => !exclude.has(name))
          .toSorted((a, b) => a.localeCompare(b)),
        specs,
      };
      const target = path.join(root, CAPABILITIES_FILE);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`);
    },
  };
  return {
    plugin,
    detected: () =>
      new Set([
        ...[...found.values()].flat().map((use) => use.family),
        ...Object.keys(WORKER_FAMILIES.get(root) ?? {}),
      ]),
  };
}
