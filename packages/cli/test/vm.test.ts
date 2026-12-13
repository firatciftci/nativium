import { expect } from "vitest";
import { testOnVm, testSourceOnVm } from "./frameworks/vm.ts";

for (const name of ["counter", "todo", "feed", "notes", "kit"])
  testOnVm(`apps/${name}`);

testSourceOnVm(
  "keeps the frames of small functions in release stacks",
  [
    "(() => {",
    "  function inner() { return new Error().stack; }",
    "  function outer() { return inner(); }",
    "  print(outer());",
    "})();",
  ].join("\n"),
  (lines) => {
    const frames = lines
      .filter((line) => line.trimStart().startsWith("at "))
      .map((line) => line.trim().split(" ", 2)[1]);
    expect(frames.slice(0, 2)).toEqual(["inner", "outer"]);
  },
);

testSourceOnVm(
  "compiles import() and hands it to the host",
  [
    "HermesInternal.setDynamicImportCallback((specifier, attributes) =>",
    "  Promise.resolve({ default: specifier + ' ' + JSON.stringify(attributes) }));",
    "import('./chunk.js', { with: { type: 'json' } }).then((m) => print(m.default));",
  ].join("\n"),
  (lines) => expect(lines).toContain('./chunk.js {"type":"json"}'),
);
