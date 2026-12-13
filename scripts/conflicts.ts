import { readFileSync } from "node:fs";
import process from "node:process";

const MARKER = /^(?:<{7}|>{7}|\|{7})(?: |$)/;

const found: Array<string> = [];
for (const file of process.argv.slice(2)) {
  const lines = readFileSync(file, "utf8").split("\n");
  for (const [index, line] of lines.entries())
    if (MARKER.test(line)) found.push(`${file}:${index + 1}: ${line}`);
}
if (found.length > 0) {
  console.warn(
    [
      "conflict markers in staged files:",
      ...found.map((line) => `  ${line}`),
    ].join("\n"),
  );
  process.exitCode = 1;
}
