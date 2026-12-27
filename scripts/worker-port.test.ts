import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { hermesKey } from "./hermes.ts";

const root = path.resolve(import.meta.dirname, "..");
const folder = mkdtempSync(path.join(os.tmpdir(), "worker-port-"));

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

function compile(): string {
  const key = hermesKey();
  const hermes = path.join(os.homedir(), ".cache/nativium/hermes", key);
  if (!existsSync(path.join(hermes, "DONE")))
    throw new Error(`Hermes ${key} isn't built yet; run pnpm hermes`);
  const program = path.join(folder, "worker-port");
  execFileSync("clang++", [
    "-std=c++20",
    "-O1",
    "-w",
    "-MMD",
    "-MF",
    `${program}.d`,
    "-I",
    path.join(root, "crates/core/include"),
    "-I",
    path.join(hermes, "ios/include"),
    "-F",
    path.join(hermes, "macos"),
    "-framework",
    "hermesvm",
    "-framework",
    "CoreFoundation",
    "-framework",
    "Security",
    `-Wl,-rpath,${path.join(hermes, "macos")}`,
    "-Wl,-undefined,dynamic_lookup,-no_fixup_chains",
    path.join(root, "crates/core/tests/worker_port.cpp"),
    "-o",
    program,
  ]);
  const sources = readFileSync(`${program}.d`, "utf8").split(/[\s\\]+/);
  for (const source of sources)
    if (source.startsWith(root)) readFileSync(source);
  return program;
}

it("keeps the order of a module's events in a worker, stops between them when the worker ends, and never wakes a queue that has closed", () => {
  const lines = execFileSync(compile(), { encoding: "utf8" }).split("\n");
  expect(lines.slice(0, 3)).toEqual([
    "order 1 2 3 5 4 11 6 7",
    "closed after 1",
    "woken before the close",
  ]);
  expect(Number(lines[3]?.replace("backlog ", ""))).toBeLessThan(40);
  expect(lines[4]).toBe("terminated yes");
}, 120_000);
