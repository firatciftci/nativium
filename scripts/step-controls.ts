import ts from "typescript";

const RUNNERS = new Set(["didPass", "didPassInOrder"]);
const SPAWNERS = new Set([
  "spawn",
  "spawnSync",
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
  "fork",
]);

function parse(name: string, text: string): ts.SourceFile {
  return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
}

function stepImports(file: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of file.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== "./fast-steps.ts"
    )
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings != null && ts.isNamedImports(bindings))
      for (const element of bindings.elements) names.add(element.name.text);
  }
  return names;
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function calleeName({ expression }: ts.CallExpression): string | null {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return null;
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

function isSetupStep(file: ts.SourceFile, value: ts.Expression): boolean {
  return (
    ts.isObjectLiteralExpression(value) &&
    value.properties.some(
      (property) =>
        ts.isPropertyAssignment(property) &&
        property.initializer.kind === ts.SyntaxKind.TrueKeyword &&
        property.name.getText(file) === "isSetup",
    )
  );
}

function setupSteps(file: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of file.statements)
    if (ts.isVariableStatement(statement))
      for (const { name, initializer } of statement.declarationList
        .declarations)
        if (
          initializer != null &&
          ts.isIdentifier(name) &&
          isSetupStep(file, initializer)
        )
          names.add(name.text);
  return names;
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

export function uncontrolledSteps({
  fast,
  steps,
  controls,
}: {
  fast: string;
  steps: string;
  controls: string;
}): Array<string> {
  const fastFile = parse("scripts/fast.ts", fast);
  const imported = stepImports(fastFile);
  const setup = setupSteps(parse("scripts/fast-steps.ts", steps));
  const controlled = stepImports(parse("scripts/controls.test.ts", controls));
  const problems: Array<string> = [];
  const used = new Set<string>();
  const where = (node: ts.Node): string =>
    `scripts/fast.ts:${fastFile.getLineAndCharacterOfPosition(node.getStart(fastFile)).line + 1}`;
  walk(fastFile, (node) => {
    if (!ts.isCallExpression(node) || isInRunner(node)) return;
    const callee = calleeName(node) ?? "";
    if (SPAWNERS.has(callee))
      problems.push(
        `${where(node)}: starts a process outside didPass; run it as a step from scripts/fast-steps.ts`,
      );
    if (!RUNNERS.has(callee)) return;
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
    if (!setup.has(name) && !controlled.has(name))
      problems.push(
        `${name} has no control: import it in scripts/controls.test.ts and plant a fault it must catch`,
      );
  return problems;
}
