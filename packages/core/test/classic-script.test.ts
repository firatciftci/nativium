import { afterAll, beforeAll, expect, it } from "vitest";
import { runClassicScript } from "#web/classic-script";
import { transformHandler } from "#web/handler-transform";
import { transformModule } from "#web/module-transform";
import { analyzeScript } from "#web/script-parser";
import { functionFailure, syntaxFailure } from "#web/syntax-error";

const saved = {
  host: Reflect.get(globalThis, "__nativium") as unknown,
  hermes: Reflect.get(globalThis, "HermesInternal") as unknown,
};
const evaluated: Array<string> = [];

beforeAll(() => {
  Reflect.set(globalThis, "__nativium", {
    scriptTools: {
      analyze: analyzeScript,
      transformModule,
      syntaxFailure,
      functionFailure,
      transformHandler,
    },
    evaluate: (source: string): unknown => {
      evaluated.push(source);
      const name = /^(?:let|var) (\w+)/.exec(source)?.[1];
      if (name != null && source.endsWith("taken"))
        throw new SyntaxError(`Identifier '${name}' has already been declared`);
      return undefined;
    },
  });
  Reflect.set(globalThis, "HermesInternal", {});
});

afterAll(() => {
  Reflect.set(globalThis, "__nativium", saved.host);
  Reflect.set(globalThis, "HermesInternal", saved.hermes);
});

function run(source: string, context = ""): unknown {
  try {
    runClassicScript(source, "https://example.com/", context);
    return "ok";
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : error;
  }
}

it("finds the top-level lexical names and dynamic imports of a script", () => {
  expect(
    analyzeScript(
      `"use strict";\nlet a = 1, { b, c: [d] } = {}; const e = 1; class F {}\nfunction g() { var inner; }\nif (a) { var h; }`,
    ),
  ).toEqual({ lexical: ["a", "b", "d", "e", "F"], imports: [] });
  expect(analyzeScript("let a = ;")).toBeNull();
  expect(
    analyzeScript(
      "import('a'); x.import(1); f(import ('b'))",
    )?.imports.toSorted((a, b) => a - b),
  ).toEqual([0, 28]);
});

it("hands top-level let, const, and class declarations to the engine unchanged", () => {
  const source = "\nlet shared = 1; const fixed = 2; class Shared {}";
  expect(run(source)).toBe("ok");
  expect(evaluated.at(-1)).toBe(source);
});

it("adds the inserting call to a lexical redeclaration's message", () => {
  const context = "Failed to execute 'append' on 'Element': ";
  expect(run("let a = taken", context)).toBe(
    `SyntaxError: ${context}Identifier 'a' has already been declared`,
  );
  expect(run("var a = taken", context)).toBe(
    "SyntaxError: Identifier 'a' has already been declared",
  );
});

it("words the syntax errors of every dynamic function constructor as V8 does", () => {
  expect([
    functionFailure("async function", "", "a b"),
    functionFailure("async function", "a,b c", "x"),
    functionFailure("async function", "a //", "return a"),
    functionFailure("async function", "", "await += 1"),
    functionFailure("function*", "", "yield = 1"),
    functionFailure("function*", "a)", "{"),
    functionFailure("function*", "", "})"),
    functionFailure("async function*", "", "a b"),
  ]).toEqual([
    "Unexpected identifier 'b'",
    "Arg string terminates parameters early",
    "",
    "Unexpected token '+='",
    "Unexpected token '='",
    "Arg string terminates parameters early",
    "Unexpected token '}'",
    "Unexpected identifier 'b'",
  ]);
});
