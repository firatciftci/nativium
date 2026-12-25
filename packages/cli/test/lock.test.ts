import { spawn, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, expect, it, vi } from "vitest";
import { lockDirectory } from "nativium/internal/hosts";

const HOSTS = new URL("../src/hosts.ts", import.meta.url).href;
const directories: Array<string> = [];

function scratch(): string {
  const directory = mkdtempSync(path.join(tmpdir(), "nativium-lock-"));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

it("makes a second build in the same checkout wait for the first", async () => {
  const directory = scratch();
  const release = lockDirectory(directory);
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { lockDirectory } from ${JSON.stringify(HOSTS)};
lockDirectory(${JSON.stringify(directory)})();
process.stdout.write(String(Date.now()));`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    output += chunk;
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  await delay(600);
  const released = Date.now();
  release();
  await exited;
  expect(Number(output)).toBeGreaterThanOrEqual(released);
});

it("takes over a lock whose build has exited", () => {
  const directory = scratch();
  const { pid } = spawnSync(process.execPath, ["-e", ""]);
  mkdirSync(path.join(directory, ".build-lock"));
  writeFileSync(path.join(directory, ".build-lock", "pid"), String(pid));
  const wait = vi.spyOn(Atomics, "wait");
  try {
    lockDirectory(directory, 0)();
    expect(wait).not.toHaveBeenCalled();
  } finally {
    wait.mockRestore();
  }
  expect(readdirSync(directory)).toEqual([]);
});

it("gives up on a lock whose holder is still alive, naming the holder", () => {
  const directory = scratch();
  const holder = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  const lock = path.join(directory, ".build-lock");
  mkdirSync(lock);
  writeFileSync(path.join(lock, "pid"), String(holder.pid));
  const started = Date.now();
  try {
    expect(() => lockDirectory(directory, 600)).toThrow(
      `${lock} is still held after 0.6 s by pid ${holder.pid} (${process.platform === "win32" ? "command unknown" : `${process.execPath} -e setInterval(`}`,
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(600);
    expect(readdirSync(directory)).toEqual([".build-lock"]);
  } finally {
    holder.kill();
  }
});
