import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

export type Declaration = {
  declared: Array<string>;
  passed: Array<string>;
  removed: Array<string>;
};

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

export function restrictEnvironment(root: string): Array<string> {
  const { declared, passed, removed } = declarationOf(root);
  const hidden: Array<string> = [];
  for (const name of Object.keys(process.env)) {
    if (declared.includes(name) || isMatched(passed, name)) continue;
    if (!isMatched(removed, name)) hidden.push(name);
    Reflect.deleteProperty(process.env, name);
  }
  return hidden.toSorted((left, right) => left.localeCompare(right));
}

export function declaredPrint(root: string): string {
  return declarationOf(root)
    .declared.toSorted((left, right) => left.localeCompare(right))
    .map((name) => {
      const value = process.env[name];
      return `${name}${value == null ? " unset" : `=${value.replaceAll(root, "<root>")}`}`;
    })
    .join("\n");
}
