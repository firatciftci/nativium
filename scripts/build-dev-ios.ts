import { devShell } from "nativium/internal/build";
import { buildIosDevApp } from "nativium/internal/ios";
import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  options: { device: { type: "string" } },
  allowPositionals: true,
});
const { device = "sn-ios" } = values;
const [target] = positionals;
const root =
  target == null
    ? path.resolve(import.meta.dirname, "..")
    : path.resolve(target);
process.chdir(root);
const app = await buildIosDevApp(await devShell(root, "ios"));
execFileSync("xcrun", ["simctl", "install", device, app], { stdio: "inherit" });
