import type { FormatConfig } from "oxfmt";
import { readFileSync } from "node:fs";
import path from "node:path";
import { format } from "oxfmt";
import ts from "typescript";

export type Entry = {
  key: string;
  specifier: string;
  page: string;
  builds: Array<string>;
  extends?: string;
};

export type Export = { name: string; signature: string };

const root = path.resolve(import.meta.dirname, "..");
const {
  $schema: _schema,
  ignorePatterns: _ignored,
  ...FORMAT
} = JSON.parse(
  readFileSync(path.join(root, ".oxfmtrc.json"), "utf8"),
) as FormatConfig & { $schema: string };

export const ENTRIES: Array<Entry> = [
  {
    key: "vite",
    specifier: "@nativium/vite",
    page: "10-nativium-vite.md",
    builds: ["packages/vite/src/index.ts"],
  },
  {
    key: "native",
    specifier: "@nativium/core/native",
    page: "11-nativium-core-native.md",
    builds: ["packages/core/src/native.ts", "packages/core/src/native-web.ts"],
  },
  {
    key: "headless",
    specifier: "@nativium/core/headless",
    page: "12-nativium-core-headless.md",
    builds: ["packages/core/src/headless.ts"],
  },
  {
    key: "integration",
    specifier: "@nativium/core/integration",
    page: "13-nativium-core-integration.md",
    builds: ["packages/core/src/integration.ts"],
  },
  {
    key: "svelte-vite",
    specifier: "@nativium/svelte/vite",
    page: "14-nativium-svelte.md",
    builds: ["packages/svelte/src/vite.ts"],
  },
  {
    key: "svelte-native",
    specifier: "@nativium/svelte/native",
    page: "14-nativium-svelte.md",
    builds: ["packages/svelte/src/native.ts"],
    extends: "native",
  },
  {
    key: "svelte-headless",
    specifier: "@nativium/svelte/headless",
    page: "14-nativium-svelte.md",
    builds: ["packages/svelte/src/headless.ts"],
    extends: "headless",
  },
  {
    key: "sveltekit",
    specifier: "@nativium/sveltekit/vite",
    page: "15-nativium-sveltekit.md",
    builds: ["packages/sveltekit/src/vite.ts"],
  },
];

export const UI_BUILDS = [
  "packages/ui/src/native/index.ts",
  "packages/ui/src/web/index.ts",
];

const PRINTER = ts.createPrinter({ removeComments: true });
const printNode = PRINTER.printNode.bind(PRINTER) as (
  hint: ts.EmitHint,
  node: ts.Node,
  sourceFile?: ts.SourceFile,
) => string;

const program = ts.createProgram(
  ENTRIES.flatMap((entry) => entry.builds.map((file) => path.join(root, file))),
  {
    target: ts.ScriptTarget.ES2024,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowImportingTsExtensions: true,
    noEmit: true,
    skipLibCheck: true,
    strict: true,
  },
);

const EXPORT = [ts.factory.createModifier(ts.SyntaxKind.ExportKeyword)];
const KEPT_MODIFIERS = new Set([
  ts.SyntaxKind.StaticKeyword,
  ts.SyntaxKind.ReadonlyKeyword,
]);

function isHidden(member: ts.ClassElement): boolean {
  if (member.name != null && ts.isPrivateIdentifier(member.name)) return true;
  if (ts.isClassStaticBlockDeclaration(member)) return true;
  const modifiers = ts.canHaveModifiers(member)
    ? (ts.getModifiers(member) ?? [])
    : [];
  return modifiers.some(
    (modifier) =>
      modifier.kind === ts.SyntaxKind.PrivateKeyword ||
      modifier.kind === ts.SyntaxKind.ProtectedKeyword,
  );
}

function kept(
  modifiers: ts.NodeArray<ts.ModifierLike> | undefined,
): Array<ts.Modifier> {
  const out: Array<ts.Modifier> = [];
  const all = modifiers ?? [];
  for (const modifier of all)
    if (ts.isModifier(modifier) && KEPT_MODIFIERS.has(modifier.kind))
      out.push(modifier);
  return out;
}

function parameters(
  list: ts.NodeArray<ts.ParameterDeclaration>,
): Array<ts.ParameterDeclaration> {
  return list.map((parameter) => {
    const { name } = parameter;
    const printed = ts.isIdentifier(name)
      ? ts.factory.createIdentifier(name.text.replace(/^_+/, ""))
      : ts.factory.createIdentifier("options");
    const isOptional =
      parameter.questionToken != null || parameter.initializer != null;
    return ts.factory.createParameterDeclaration(
      undefined,
      parameter.dotDotDotToken,
      printed,
      isOptional
        ? ts.factory.createToken(ts.SyntaxKind.QuestionToken)
        : undefined,
      parameter.type ?? inferred(parameter),
      undefined,
    );
  });
}

function inferred(parameter: ts.ParameterDeclaration): ts.TypeNode {
  const checker = program.getTypeChecker();
  const node = checker.typeToTypeNode(
    checker.getTypeAtLocation(parameter),
    undefined,
    ts.NodeBuilderFlags.NoTruncation,
  );
  if (node == null)
    throw new Error(`${parameter.getText()} has no printable type`);
  return node;
}

function isImplementation(
  member: ts.ClassElement,
  members: ts.NodeArray<ts.ClassElement>,
): boolean {
  if (!ts.isMethodDeclaration(member) || member.body == null) return false;
  const name = member.name.getText();
  return members.some(
    (other) =>
      other !== member &&
      ts.isMethodDeclaration(other) &&
      other.body == null &&
      other.name.getText() === name,
  );
}

function interfaceShape(
  node: ts.ClassDeclaration,
  name: string,
): ts.InterfaceDeclaration {
  const members: Array<ts.TypeElement> = [];
  for (const member of node.members) {
    if (isHidden(member) || isImplementation(member, node.members)) continue;
    if (ts.isMethodDeclaration(member))
      members.push(
        ts.factory.createMethodSignature(
          undefined,
          member.name,
          member.questionToken,
          member.typeParameters,
          parameters(member.parameters),
          member.type,
        ),
      );
    else if (ts.isPropertyDeclaration(member))
      members.push(
        ts.factory.createPropertySignature(
          kept(member.modifiers),
          member.name,
          member.questionToken,
          member.type,
        ),
      );
    else if (ts.isGetAccessorDeclaration(member))
      members.push(
        ts.factory.createPropertySignature(
          node.members.some(
            (other) =>
              ts.isSetAccessorDeclaration(other) &&
              other.name.getText() === member.name.getText(),
          )
            ? undefined
            : [ts.factory.createModifier(ts.SyntaxKind.ReadonlyKeyword)],
          member.name,
          undefined,
          member.type,
        ),
      );
  }
  return ts.factory.createInterfaceDeclaration(
    EXPORT,
    name,
    node.typeParameters,
    undefined,
    members,
  );
}

function classShape(
  node: ts.ClassDeclaration,
  name: string,
): ts.ClassDeclaration {
  const members: Array<ts.ClassElement> = [];
  for (const member of node.members) {
    if (isHidden(member) || isImplementation(member, node.members)) continue;
    if (ts.isMethodDeclaration(member))
      members.push(
        ts.factory.createMethodDeclaration(
          kept(member.modifiers),
          undefined,
          member.name,
          member.questionToken,
          member.typeParameters,
          parameters(member.parameters),
          member.type,
          undefined,
        ),
      );
    else if (ts.isConstructorDeclaration(member))
      members.push(
        ts.factory.createConstructorDeclaration(
          undefined,
          parameters(member.parameters),
          undefined,
        ),
      );
    else if (ts.isPropertyDeclaration(member))
      members.push(
        ts.factory.createPropertyDeclaration(
          kept(member.modifiers),
          member.name,
          member.questionToken,
          member.type,
          undefined,
        ),
      );
    else if (ts.isGetAccessorDeclaration(member))
      members.push(
        ts.factory.createGetAccessorDeclaration(
          kept(member.modifiers),
          member.name,
          [],
          member.type,
          undefined,
        ),
      );
  }
  return ts.factory.createClassDeclaration(
    EXPORT,
    name,
    node.typeParameters,
    node.heritageClauses,
    members,
  );
}

function shape(node: ts.Node, name: string, isTypeOnly: boolean): ts.Node {
  if (ts.isFunctionDeclaration(node))
    return ts.factory.createFunctionDeclaration(
      EXPORT,
      undefined,
      name,
      node.typeParameters,
      parameters(node.parameters),
      node.type,
      undefined,
    );
  if (ts.isTypeAliasDeclaration(node))
    return ts.factory.createTypeAliasDeclaration(
      EXPORT,
      name,
      node.typeParameters,
      node.type,
    );
  if (ts.isClassDeclaration(node))
    return isTypeOnly ? interfaceShape(node, name) : classShape(node, name);
  throw new Error(`${name} is exported as an unsupported kind of declaration`);
}

const PACKAGES = path.join(root, "packages").split(path.sep).join("/");

function isInternal(declaration: ts.Declaration): boolean {
  const file = declaration.getSourceFile().fileName;
  return file.startsWith(PACKAGES) && !file.includes("node_modules");
}

function literalUnion(
  checker: ts.TypeChecker,
  node: ts.TypeNode,
): ts.TypeNode | null {
  const type = checker.getTypeFromTypeNode(node);
  const parts = type.isUnion() ? type.types : [type];
  const literals: Array<ts.TypeNode> = [];
  for (const part of parts) {
    if (!part.isStringLiteral()) return null;
    literals.push(
      ts.factory.createLiteralTypeNode(
        ts.factory.createStringLiteral(part.value),
      ),
    );
  }
  return ts.factory.createUnionTypeNode(literals);
}

function queriedValue(
  checker: ts.TypeChecker,
  node: ts.TypeNode,
): ts.Symbol | null {
  let current = node;
  while (
    ts.isParenthesizedTypeNode(current) ||
    ts.isIndexedAccessTypeNode(current)
  )
    current = ts.isParenthesizedTypeNode(current)
      ? current.type
      : current.objectType;
  if (!ts.isTypeQueryNode(current)) return null;
  const symbol = checker.getSymbolAtLocation(current.exprName);
  return symbol == null ? null : resolve(checker, symbol);
}

function resolve(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  return symbol.flags & ts.SymbolFlags.Alias
    ? checker.getAliasedSymbol(symbol)
    : symbol;
}

function merged(node: ts.IntersectionTypeNode): ts.TypeNode {
  const members: Array<ts.TypeElement> = [];
  for (const part of node.types) {
    if (!ts.isTypeLiteralNode(part)) return node;
    members.push(...part.members);
  }
  return ts.factory.createTypeLiteralNode(members);
}

function flattened(node: ts.UnionTypeNode): ts.TypeNode {
  const parts: Array<ts.TypeNode> = [];
  for (const part of node.types) {
    const inner = ts.isParenthesizedTypeNode(part) ? part.type : part;
    if (ts.isUnionTypeNode(inner)) parts.push(...inner.types);
    else parts.push(part);
  }
  return ts.factory.createUnionTypeNode(parts);
}

function referenced(
  checker: ts.TypeChecker,
  names: Map<ts.Symbol, string>,
  where: string,
  node: ts.TypeReferenceNode,
  visit: (node: ts.Node) => ts.Node,
): ts.Node | null {
  const symbol = checker.getSymbolAtLocation(node.typeName);
  const target = symbol == null ? null : resolve(checker, symbol);
  if (target == null) return null;
  const name = names.get(target);
  if (name != null)
    return ts.factory.createTypeReferenceNode(
      name,
      node.typeArguments?.map((argument) => visit(argument) as ts.TypeNode),
    );
  const [declaration] = target.declarations ?? [];
  if (
    declaration == null ||
    ts.isTypeParameterDeclaration(declaration) ||
    !isInternal(declaration)
  )
    return null;
  if (
    ts.isTypeAliasDeclaration(declaration) &&
    declaration.typeParameters == null
  )
    return visit(declaration.type);
  throw new Error(`${where} exposes the internal type ${target.name}`);
}

function queried(
  checker: ts.TypeChecker,
  where: string,
  node: ts.TypeQueryNode | ts.IndexedAccessTypeNode,
): ts.Node | null {
  const value = queriedValue(checker, node);
  const [declaration] = value?.declarations ?? [];
  if (declaration == null || !isInternal(declaration)) return null;
  const union = literalUnion(checker, node);
  if (union == null)
    throw new Error(`${where} exposes the internal value ${value?.name}`);
  return union;
}

function publicTypes(
  checker: ts.TypeChecker,
  names: Map<ts.Symbol, string>,
  where: string,
): (node: ts.Node) => ts.Node {
  const visit = (node: ts.Node): ts.Node => {
    const replaced = ts.isTypeReferenceNode(node)
      ? referenced(checker, names, where, node, visit)
      : ts.isTypeQueryNode(node) || ts.isIndexedAccessTypeNode(node)
        ? queried(checker, where, node)
        : null;
    if (replaced != null) return replaced;
    const next = ts.visitEachChild(node, visit, undefined);
    if (ts.isIntersectionTypeNode(next)) return merged(next);
    if (ts.isUnionTypeNode(next)) return flattened(next);
    return next;
  };
  return visit;
}

function isTypeOnlyExport(symbol: ts.Symbol): boolean {
  return (symbol.declarations ?? []).some(
    (declaration) =>
      ts.isExportSpecifier(declaration) &&
      (declaration.isTypeOnly || declaration.parent.parent.isTypeOnly),
  );
}

function signatureOf(
  checker: ts.TypeChecker,
  names: Map<ts.Symbol, string>,
  exported: ts.Symbol,
): string {
  const symbol = resolve(checker, exported);
  const { name } = exported;
  const isTypeOnly = isTypeOnlyExport(exported);
  const declarations = symbol.declarations ?? [];
  const functions = declarations.filter((declaration) =>
    ts.isFunctionDeclaration(declaration),
  );
  const chosen =
    functions.length > 1
      ? functions.filter((declaration) => declaration.body == null)
      : declarations;
  const printed: Array<string> = [];
  for (const declaration of chosen) {
    const node = publicTypes(
      checker,
      names,
      name,
    )(shape(declaration, name, isTypeOnly));
    printed.push(printNode(ts.EmitHint.Unspecified, node));
  }
  return printed.join("\n");
}

export function exportsOf(file: string): Array<Export> {
  const source = program.getSourceFile(path.join(root, file));
  if (source == null) throw new Error(`${file} is not in the program`);
  const checker = program.getTypeChecker();
  const module = checker.getSymbolAtLocation(source);
  if (module == null) throw new Error(`${file} has no exports`);
  const symbols = checker.getExportsOfModule(module);
  const names = new Map<ts.Symbol, string>();
  for (const symbol of symbols)
    names.set(resolve(checker, symbol), symbol.name);
  const out: Array<Export> = Array.from(symbols, (symbol) => ({
    name: symbol.name,
    signature: signatureOf(checker, names, symbol),
  }));
  return out.toSorted((a, b) => a.name.localeCompare(b.name));
}

export function exportedNames(file: string): Array<string> {
  const text = readFileSync(path.join(root, file), "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2024);
  const names: Array<string> = [];
  for (const statement of source.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause != null &&
      ts.isNamedExports(statement.exportClause)
    )
      for (const element of statement.exportClause.elements)
        names.push(element.name.text);
  }
  return names.toSorted((a, b) => a.localeCompare(b));
}

async function formatted(markdown: string): Promise<string> {
  const { code, errors } = await format("section.md", markdown, FORMAT);
  const [error] = errors;
  if (error != null)
    throw new Error(`oxfmt rejected a section: ${error.message}`);
  return code.trim();
}

export async function apiSections(): Promise<Record<string, string>> {
  const sections: Record<string, string> = {};
  for (const entry of ENTRIES) {
    const [first = ""] = entry.builds;
    const base = ENTRIES.find(({ key }) => key === entry.extends);
    const inherited = new Map(
      exportsOf(base?.builds[0] ?? first).map((item) => [
        item.name,
        item.signature,
      ]),
    );
    const exports = exportsOf(first).filter(
      ({ name, signature }) =>
        base == null || inherited.get(name) !== signature,
    );
    const values = exports
      .filter(({ signature }) => /^export (?:function|class) /.test(signature))
      .map(({ name }) => name);
    sections[entry.key] = await formatted(
      `\`\`\`ts\nimport { ${values.join(", ")} } from "${entry.specifier}";\n\`\`\`\n`,
    );
    for (const { name, signature } of exports)
      sections[`${entry.key}-${name}`] = await formatted(
        `\`\`\`ts\n${signature}\n\`\`\`\n`,
      );
  }
  sections["ui-components"] = exportedNames(UI_BUILDS[0] ?? "")
    .map((name) => `- \`${name}\``)
    .join("\n");
  return sections;
}
