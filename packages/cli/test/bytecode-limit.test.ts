import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { compile } from "nativium/internal/build";

function compileFunctions(count: number): void {
  const bundle = mkdtempSync(path.join(tmpdir(), "sn-bytecode-limit-"));
  onTestFinished(() => rmSync(bundle, { recursive: true, force: true }));
  let code = "(async function () {\nawait 0;\nglobalThis.all = () => [\n";
  for (let index = 0; index < count; index++) code += `f${index},\n`;
  code += "];\n";
  for (let index = 0; index < count; index++)
    code += `function f${index}() {}\n`;
  writeFileSync(path.join(bundle, "main.js"), `${code}})();\n`);
  compile(bundle);
}

it("explains why a file with too many functions beside a top-level await doesn't compile", () => {
  expect(() => compileFunctions(65_536)).not.toThrow();
  expect(() => compileFunctions(65_537)).toThrow(
    /main\.js has a function that is too large to compile.*65,536 variables.*top-level `await`.*import\(\)/s,
  );
}, 120_000);
