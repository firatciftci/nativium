import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const keyFile = fileURLToPath(
  new URL("../../../cli/hermesc/KEY", import.meta.url),
);
const key = existsSync(keyFile) ? readFileSync(keyFile, "utf8").trim() : "";
const vm = path.join(
  homedir(),
  ".cache/nativium/hermes",
  key,
  "macos/bin/hermes",
);

export const hasVM =
  key !== "" && process.platform === "darwin" && existsSync(vm);

export async function printInVM(
  expression: string,
  flags: Array<string>,
): Promise<string> {
  const dir = mkdtempSync(path.join(tmpdir(), "nativium-vm-"));
  const file = path.join(dir, "probe.js");
  writeFileSync(file, `Promise.resolve(${expression}).then(print);\n`);
  const { stdout } = await run(vm, [...flags, file]);
  return stdout.trim();
}
