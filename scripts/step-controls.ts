import ts from "typescript";

const RUNNERS = new Set(["didPass", "didPassInOrder"]);
const PROCESS_MODULES = new Set([
  "child_process",
  "node:child_process",
  "cross-spawn",
  "execa",
  "tinyexec",
]);
const MODULES = new Set([
  ...PROCESS_MODULES,
  "node:buffer",
  "node:fs",
  "node:os",
  "node:path",
  "node:process",
  "./disk-full.ts",
  "./step-outcome.ts",
  "./fast-steps.ts",
]);
export const SETUP_STEPS = new Set([
  "KIT_SYNC",
  "WPT_CHECKOUTS",
  "HERMES_INSTALL",
]);

function parse(name: string, text: string): ts.SourceFile {
  return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
}

function imports(file: ts.SourceFile): Array<ts.ImportDeclaration> {
  return file.statements.filter(
    (statement): statement is ts.ImportDeclaration =>
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier),
  );
}

function moduleOf(declaration: ts.ImportDeclaration): string {
  return (declaration.moduleSpecifier as ts.StringLiteral).text;
}

function boundNames(declaration: ts.ImportDeclaration): Array<string> {
  const clause = declaration.importClause;
  if (clause == null) return [];
  const names = clause.name == null ? [] : [clause.name.text];
  const bindings = clause.namedBindings;
  if (bindings == null) return names;
  if (ts.isNamespaceImport(bindings)) return [...names, bindings.name.text];
  for (const element of bindings.elements) names.push(element.name.text);
  return names;
}

function stepImports(file: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const declaration of imports(file))
    if (moduleOf(declaration) === "./fast-steps.ts")
      for (const name of boundNames(declaration)) names.add(name);
  return names;
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function isInRunner(node: ts.Node): boolean {
  for (let parent = node.parent; ; parent = parent.parent) {
    if (ts.isSourceFile(parent)) return false;
    if (
      ts.isFunctionDeclaration(parent) &&
      RUNNERS.has(parent.name?.text ?? "")
    )
      return true;
  }
}

function isInImport(node: ts.Node): boolean {
  for (let parent = node.parent; ; parent = parent.parent) {
    if (ts.isSourceFile(parent)) return false;
    if (ts.isImportDeclaration(parent)) return true;
  }
}

function isPropertyName(node: ts.Identifier): boolean {
  const { parent } = node;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node)
  );
}

function stepName(node: ts.Expression): string | null {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression))
    return node.expression.text;
  return null;
}

function runnerSteps(call: ts.CallExpression): Array<ts.Expression> {
  const [first] = call.arguments;
  if (first == null) return [];
  return ts.isArrayLiteralExpression(first) ? [...first.elements] : [first];
}

function isModuleLoad(node: ts.Node): boolean {
  if (!ts.isCallExpression(node)) return false;
  const isLoader =
    node.expression.kind === ts.SyntaxKind.ImportKeyword ||
    (ts.isIdentifier(node.expression) && node.expression.text === "require");
  return isLoader && node.arguments.length > 0;
}

export function registeredControls(
  controls: string,
): Array<{ steps: Array<string>; title: string }> {
  const file = parse("scripts/controls.test.ts", controls);
  const registered: Array<{ steps: Array<string>; title: string }> = [];
  walk(file, (node) => {
    if (
      !ts.isCallExpression(node) ||
      !ts.isIdentifier(node.expression) ||
      node.expression.text !== "control"
    )
      return;
    const [names, title] = node.arguments;
    if (
      names == null ||
      title == null ||
      !ts.isArrayLiteralExpression(names) ||
      !ts.isStringLiteralLike(title)
    )
      return;
    registered.push({
      steps: names.elements.flatMap((element) =>
        ts.isStringLiteralLike(element) ? [element.text] : [],
      ),
      title: title.text,
    });
  });
  return registered;
}

export function uncontrolledSteps({
  fast,
  controls,
}: {
  fast: string;
  controls: string;
}): Array<string> {
  const fastFile = parse("scripts/fast.ts", fast);
  const imported = stepImports(fastFile);
  const controlled = new Set(
    registeredControls(controls).flatMap(({ steps }) => steps),
  );
  const problems: Array<string> = [];
  const used = new Set<string>();
  const spawners = new Set<string>();
  const where = (node: ts.Node): string =>
    `scripts/fast.ts:${fastFile.getLineAndCharacterOfPosition(node.getStart(fastFile)).line + 1}`;
  for (const declaration of imports(fastFile)) {
    const name = moduleOf(declaration);
    if (!MODULES.has(name))
      problems.push(
        `${where(declaration)}: imports ${name}, which step-controls can't see into; run its work as a step from scripts/fast-steps.ts`,
      );
    if (PROCESS_MODULES.has(name))
      for (const bound of boundNames(declaration)) spawners.add(bound);
  }
  walk(fastFile, (node) => {
    if (isModuleLoad(node))
      problems.push(
        `${where(node)}: loads a module at run time; import it statically so step-controls can check it`,
      );
    if (
      ts.isIdentifier(node) &&
      spawners.has(node.text) &&
      !isPropertyName(node) &&
      !isInImport(node) &&
      !isInRunner(node)
    )
      problems.push(
        `${where(node)}: uses ${node.text} outside didPass; run the process as a step from scripts/fast-steps.ts`,
      );
    if (
      !ts.isCallExpression(node) ||
      !ts.isIdentifier(node.expression) ||
      !RUNNERS.has(node.expression.text) ||
      isInRunner(node)
    )
      return;
    for (const element of runnerSteps(node)) {
      const name = stepName(element);
      if (name != null && imported.has(name)) used.add(name);
      else
        problems.push(
          `${where(element)}: runs a step that isn't from scripts/fast-steps.ts; define it there and give it a control in scripts/controls.test.ts`,
        );
    }
  });
  const names = [...used].toSorted((left, right) => left.localeCompare(right));
  for (const name of names)
    if (!SETUP_STEPS.has(name) && !controlled.has(name))
      problems.push(
        `${name} has no control: register one with control(["${name}"], ...) in scripts/controls.test.ts that plants a fault the step must catch`,
      );
  return problems;
}
