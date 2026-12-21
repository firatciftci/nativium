import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

export type Declaration = { declared: Array<string>; passed: Array<string> };

export function declarationOf(root: string): Declaration {
  return JSON.parse(
    readFileSync(path.join(root, "tools/test-environment.json"), "utf8"),
  ) as Declaration;
}

function isMatched(patterns: Array<string>, name: string): boolean {
  return patterns.some((pattern) =>
    pattern.endsWith("*")
      ? name.startsWith(pattern.slice(0, -1))
      : name === pattern,
  );
}

export function restrictEnvironment(root: string): void {
  const { declared, passed } = declarationOf(root);
  for (const name of Object.keys(process.env))
    if (!declared.includes(name) && !isMatched(passed, name))
      Reflect.deleteProperty(process.env, name);
  process.env.NATIVIUM_TEST_RUN = "1";
}

export function declaredLines(root: string): Array<[string, string]> {
  return declarationOf(root)
    .declared.toSorted((left, right) => left.localeCompare(right))
    .map((name) => {
      const value = process.env[name];
      return [
        name,
        `${name}${value == null ? " unset" : `=${value.replaceAll(root, "<root>")}`}`,
      ];
    });
}

export function declaredPrint(root: string): string {
  return declaredLines(root)
    .map(([, line]) => line)
    .join("\n");
}
