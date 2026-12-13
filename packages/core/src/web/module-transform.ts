import type {
  AnyNode,
  ExportAllDeclaration,
  ExportNamedDeclaration,
  Identifier,
  ImportDeclaration,
  Literal,
  Node,
  Pattern,
  Program,
} from "acorn";
import { parse } from "acorn";
import MagicString from "magic-string";
import { childrenOf } from "./script-parser.ts";
import { syntaxFailure } from "./syntax-error.ts";

export type ModuleTransform =
  | {
      code: string;
      imports: Array<string>;
      types: Array<string | null>;
      exports: Array<string>;
      stars: Array<number>;
      requests: Array<
        [index: number, name: string, line: number, column: number]
      >;
      isAsync: boolean;
      mappings: Array<Array<Array<number>>>;
    }
  | { error: string; line: number; column: number };

export type Parent = Node & Record<string, unknown>;

function positionsOf(source: string): (offset: number) => [number, number] {
  const starts = [0];
  for (const match of source.matchAll(/\r\n?|[\n\u{2028}\u{2029}]/gu))
    starts.push(match.index + match[0].length);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((starts[middle] ?? 0) <= offset) low = middle;
      else high = middle - 1;
    }
    return [low, offset - (starts[low] ?? 0)];
  };
}

function callsAtCallee(
  source: string,
  mappings: Array<Array<Array<number>>>,
  calls: Array<[paren: number, callee: number]>,
): Array<Array<Array<number>>> {
  const positionOf = positionsOf(source);
  const callees = new Map<string, [number, number]>();
  for (const [paren, callee] of calls)
    callees.set(positionOf(paren).join(":"), positionOf(callee));
  for (const segments of mappings)
    for (const segment of segments) {
      const callee = callees.get(`${segment[2]}:${segment[3]}`);
      if (callee != null) segment.splice(2, 2, ...callee);
    }
  return mappings;
}

const LABELED = new Set([
  "LabeledStatement",
  "BreakStatement",
  "ContinueStatement",
]);
const NOT_REFERENCES = new Set([
  "MetaProperty",
  "ExportSpecifier",
  "ExportAllDeclaration",
]);
const FUNCTION_NODES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);
const FUNCTION = /Function(?:Expression|Declaration)$|Method$/;
const BLOCK = /^BlockStatement$|^SwitchStatement$|^For(?:In|Of)?Statement$/;

function nameOf(node: Identifier | Literal): string {
  return node.type === "Identifier" ? node.name : String(node.value);
}

function bindingNames(
  pattern: Pattern | null,
  out: Array<string> = [],
): Array<string> {
  if (pattern == null) return out;
  switch (pattern.type) {
    case "Identifier": {
      out.push(pattern.name);
      break;
    }
    case "ObjectPattern": {
      for (const property of pattern.properties)
        bindingNames(
          property.type === "RestElement" ? property.argument : property.value,
          out,
        );
      break;
    }
    case "ArrayPattern": {
      for (const element of pattern.elements) bindingNames(element, out);
      break;
    }
    case "AssignmentPattern": {
      bindingNames(pattern.left, out);
      break;
    }
    case "RestElement": {
      bindingNames(pattern.argument, out);
      break;
    }
    default:
  }
  return out;
}

function isFunction(
  node: Node,
): node is Node & { id?: Identifier | null; params: Array<Pattern> } {
  return FUNCTION.test(node.type);
}

function isTopLevelAwait(program: Program): boolean {
  const pending: Array<Node> = [...program.body];
  while (pending.length > 0) {
    const node = pending.pop();
    if (node == null || isFunction(node) || node.type === "ClassBody") continue;
    if (node.type === "AwaitExpression") return true;
    if (
      node.type === "ForOfStatement" &&
      (node as { await?: boolean }).await === true
    )
      return true;
    pending.push(...childrenOf(node));
  }
  return false;
}

export function isReference(
  id: Identifier,
  parent: Parent,
  inPattern: WeakSet<Node>,
): boolean {
  if (parent.type === "CatchClause") return false;
  if (
    (parent.type === "VariableDeclarator" ||
      parent.type === "ClassDeclaration") &&
    parent.id === id
  )
    return false;
  if (isFunction(parent))
    return parent.id !== id && !parent.params.includes(id);
  if (parent.type === "MethodDefinition" && parent.computed !== true)
    return false;
  if (parent.type === "PropertyDefinition" && parent.computed !== true)
    return parent.value === id;
  if (
    parent.type === "Property" &&
    parent.computed !== true &&
    parent.key === id
  )
    return false;
  if (inPattern.has(parent) && parent.value === id) return false;
  if (
    parent.type === "MemberExpression" &&
    parent.property === id &&
    parent.computed !== true
  )
    return false;
  if (LABELED.has(parent.type) && parent.label === id) return false;
  if (NOT_REFERENCES.has(parent.type)) return false;
  return id.name !== "arguments";
}

export type ScopeWalk = {
  identifiers: Array<[Identifier, Array<Node>]>;
  isShadowed: (name: string, stack: Array<Node>) => boolean;
  inPattern: WeakSet<Node>;
};

export function walkScopes(
  program: Program,
  predeclared: Array<string>,
  onNode: (node: AnyNode) => void = () => {},
): ScopeWalk {
  const scopes = new WeakMap<Node, Set<string>>([
    [program, new Set(predeclared)],
  ]);
  const inPattern = new WeakSet<Node>();
  const declare = (scope: Node, name: string): void => {
    const names = scopes.get(scope) ?? new Set<string>();
    names.add(name);
    scopes.set(scope, names);
  };
  const identifiers: Array<[Identifier, Array<Node>]> = [];
  const blockOf = (stack: Array<Node>): Node =>
    stack.find((item) => BLOCK.test(item.type)) ?? program;
  const visit = (
    node: AnyNode,
    stack: Array<Node>,
    kinds: Array<string>,
  ): void => {
    if (node.type === "ImportDeclaration") return;
    onNode(node);
    const parent = stack[0];
    if (node.type === "Identifier") {
      if (parent != null) identifiers.push([node, [...stack]]);
    } else if (FUNCTION_NODES.has(node.type) && "params" in node) {
      if (node.type === "FunctionDeclaration" && node.id != null)
        declare(blockOf(stack), node.id.name);
      if (node.type === "FunctionExpression" && node.id != null)
        declare(node, node.id.name);
      for (const param of node.params)
        for (const name of bindingNames(param)) declare(node, name);
    } else if (node.type === "ClassDeclaration" && node.id != null)
      declare(blockOf(stack), node.id.name);
    else if (node.type === "ClassExpression" && node.id != null)
      declare(node, node.id.name);
    else if (node.type === "Property" && parent?.type === "ObjectPattern")
      inPattern.add(node);
    else if (node.type === "VariableDeclarator")
      for (const name of bindingNames(node.id))
        declare(
          kinds[0] === "var"
            ? (stack.find((item) => isFunction(item)) ?? program)
            : blockOf(stack),
          name,
        );
    else if (node.type === "CatchClause" && node.param != null)
      for (const name of bindingNames(node.param)) declare(node, name);
    const isSkipped = (child: Node): boolean =>
      (node.type === "IfStatement" && node.alternate === child) ||
      (node.type === "SwitchStatement" && node.discriminant === child);
    const nextKinds =
      node.type === "VariableDeclaration" ? [node.kind, ...kinds] : kinds;
    for (const child of childrenOf(node))
      visit(
        child as AnyNode,
        isSkipped(child) ? stack : [node, ...stack],
        nextKinds,
      );
  };
  visit(program, [], []);
  return {
    identifiers,
    isShadowed: (name, stack) =>
      stack.some((node) => scopes.get(node)?.has(name) === true),
    inPattern,
  };
}

export function transformModule(
  source: string,
  importName: string,
): ModuleTransform {
  let program: Program;
  try {
    program = parse(source, {
      ecmaVersion: "latest",
      sourceType: "module",
      locations: true,
    });
  } catch {
    const failure = syntaxFailure(source, true);
    return {
      error: failure?.message ?? "Unexpected token",
      line: failure?.line ?? 1,
      column: failure?.column ?? 1,
    };
  }
  const s = new MagicString(source);
  if (source.startsWith("#!")) s.overwrite(0, 2, "//");
  const blank = (from: number, to: number, text = ""): void => {
    const gap = source.slice(from, to);
    const padded =
      text +
      gap.slice(text.length).replaceAll(/[^\n\r\u{2028}\u{2029}]/gu, " ");
    if (from < to) s.overwrite(from, to, padded);
  };
  const prologue: Array<string> = [];
  const imports: Array<string> = [];
  const types: Array<string | null> = [];
  const exports = new Set<string>();
  const stars: Array<number> = [];
  const requests: Array<[number, string, number, number]> = [];
  const request = (
    index: number,
    node: Identifier | Literal,
    name: string,
  ): void => {
    requests.push([
      index,
      name,
      node.loc?.start.line ?? 1,
      (node.loc?.start.column ?? 0) + 1,
    ]);
  };
  const bindings = new Map<string, string>();
  const importId = (specifier: string): string => {
    if (!imports.includes(specifier)) imports.push(specifier);
    return `$sn${imports.indexOf(specifier)}`;
  };
  const exportName = (name: string, local: string): void => {
    exports.add(name);
    prologue.push(`__sn_export(${JSON.stringify(name)},()=>${local});`);
  };
  const hoisted = new Set<number>();
  const hoist = (
    node: ImportDeclaration | ExportNamedDeclaration | ExportAllDeclaration,
  ): string => {
    const specifier = String(node.source!.value);
    const id = importId(specifier);
    const index = imports.indexOf(specifier);
    const type = node.attributes.find(
      (attribute) => nameOf(attribute.key) === "type",
    );
    types[index] ??= type == null ? null : String(type.value.value);
    blank(node.start, node.end);
    if (!hoisted.has(index)) {
      hoisted.add(index);
      prologue.unshift(`const ${id}=__sn_import(${index});`);
    }
    return id;
  };
  for (const node of program.body) {
    if (node.type !== "ImportDeclaration") {
      continue;
    }

    const id = hoist(node);
    const index = imports.indexOf(String(node.source.value));
    for (const specifier of node.specifiers) {
      if (specifier.type === "ImportSpecifier")
        request(index, specifier.imported, nameOf(specifier.imported));
      else if (specifier.type === "ImportDefaultSpecifier")
        request(index, specifier.local, "default");
      if (specifier.type === "ImportSpecifier")
        bindings.set(
          specifier.local.name,
          specifier.imported.type === "Identifier"
            ? `${id}.${specifier.imported.name}`
            : `${id}[${JSON.stringify(specifier.imported.value)}]`,
        );
      else if (specifier.type === "ImportDefaultSpecifier")
        bindings.set(specifier.local.name, `${id}.default`);
      else bindings.set(specifier.local.name, id);
    }
  }
  for (const node of program.body) {
    switch (node.type) {
      case "ExportNamedDeclaration": {
        if (node.source != null) {
          const id = hoist(node);
          const index = imports.indexOf(String(node.source.value));
          for (const specifier of node.specifiers)
            request(index, specifier.local, nameOf(specifier.local));
          for (const specifier of node.specifiers)
            exportName(
              nameOf(specifier.exported),
              specifier.local.type === "Identifier"
                ? `${id}.${specifier.local.name}`
                : `${id}[${JSON.stringify(specifier.local.value)}]`,
            );
        } else if (node.declaration != null) {
          const declaration = node.declaration;
          if (declaration.type === "VariableDeclaration")
            for (const declarator of declaration.declarations)
              for (const name of bindingNames(declarator.id))
                exportName(name, name);
          else exportName(declaration.id.name, declaration.id.name);
          blank(node.start, declaration.start);
        } else {
          blank(node.start, node.end);
          for (const specifier of node.specifiers) {
            const local = nameOf(specifier.local);
            exportName(
              nameOf(specifier.exported),
              bindings.get(local) ?? local,
            );
          }
        }
        break;
      }
      case "ExportDefaultDeclaration": {
        const declaration = node.declaration as Node & {
          id?: Identifier | null;
        };
        if (
          declaration.id != null &&
          (declaration.type === "FunctionDeclaration" ||
            declaration.type === "ClassDeclaration")
        ) {
          blank(node.start, declaration.start);
          exportName("default", declaration.id.name);
        } else {
          const text = "let $sndefault=";
          if (declaration.start - node.start >= text.length)
            blank(node.start, declaration.start, text);
          else s.overwrite(node.start, declaration.start, text);
          if (source[node.end - 1] !== ";") s.appendLeft(node.end, ";");
          exportName("default", "$sndefault");
        }
        break;
      }
      case "ExportAllDeclaration": {
        const id = hoist(node);
        if (node.exported == null)
          stars.push(imports.indexOf(String(node.source.value)));
        else exportName(nameOf(node.exported), id);
        break;
      }
      default:
    }
  }
  const { identifiers, isShadowed, inPattern } = walkScopes(
    program,
    [],
    (node) => {
      if (node.type === "MetaProperty" && node.meta.name === "import")
        blank(node.start, node.end, "$snmeta");
      else if (node.type === "ImportExpression")
        s.overwrite(node.start, node.start + 6, importName);
    },
  );
  const calls: Array<[paren: number, callee: number]> = [];
  for (const [id, stack] of identifiers) {
    const binding = bindings.get(id.name);
    const parent = stack[0] as Parent;
    if (
      binding == null ||
      isShadowed(id.name, stack) ||
      !isReference(id, parent, inPattern)
    )
      continue;
    if (parent.type === "Property" && parent.shorthand === true) {
      if (!inPattern.has(parent)) s.appendLeft(id.end, `:${binding}`);
    } else if (parent.type === "CallExpression" && parent.callee === id) {
      s.overwrite(id.start, id.end, `(0,${binding})`);
      calls.push([source.indexOf("(", id.end), id.start]);
    } else s.overwrite(id.start, id.end, binding);
  }
  const isAsync = isTopLevelAwait(program);
  const header = `(${isAsync ? "async function" : "function*"}(__sn_import,__sn_export,$snmeta,${importName},__sn_start){"use strict";${prologue.join("")}${isAsync ? "await __sn_start;" : "yield;"}`;
  s.prepend(header).append("\n})");
  const { mappings } = s.generateDecodedMap({ hires: "boundary" });
  return {
    code: s.toString(),
    mappings:
      calls.length === 0 ? mappings : callsAtCallee(source, mappings, calls),
    imports,
    types,
    exports: [...exports],
    stars,
    requests,
    isAsync,
  };
}
