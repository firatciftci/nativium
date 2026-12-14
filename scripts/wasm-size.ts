import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, rmSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const counter = path.join(root, "apps", "counter");
const copy = path.join(root, "apps", ".wasm-size");
const size = path.join(root, "scripts", "size.ts");

rmSync(copy, { recursive: true, force: true });
cpSync(counter, copy, {
  recursive: true,
  verbatimSymlinks: true,
  filter: (source) => !source.includes(`${path.sep}dist`),
});
appendFileSync(
  path.join(copy, "src", "main.ts"),
  "\nWebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));\n",
);
try {
  for (const app of [counter, copy])
    execFileSync("node", [size, app], { cwd: root, stdio: "inherit" });
} finally {
  rmSync(copy, { recursive: true, force: true });
}
