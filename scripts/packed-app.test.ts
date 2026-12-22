import { devShell } from "nativium/internal/build";
import { execFile, spawn } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { afterAll, expect, it } from "vitest";
import { packedApp, packedCli, pinnedPnpm, run } from "./packed-app.ts";

const directory = realpathSync(
  mkdtempSync(path.join(tmpdir(), "sn-packed-app-")),
);
const execFileAsync = promisify(execFile);
const PAINTED = `performance.getEntriesByName("first-contentful-paint").length > 0 ? ["h1", "#greeting", "#inline"].map((selector) => document.querySelector(selector)?.textContent).join(" | ") : "not painted"`;

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

it("names pnpm's own error line when an install fails, never a bare exit status", () => {
  const project = mkdtempSync(path.join(directory, "broken-"));
  writeFileSync(
    path.join(project, "package.json"),
    `${JSON.stringify({ name: "broken", dependencies: { missing: `file:${path.join(project, "missing.tgz")}` } })}\n`,
  );
  expect(() => run("pnpm", ["--dir", project, "install", "--offline"])).toThrow(
    /pnpm --dir \S+ install --offline exited with 1\nstderr:\n[\s\S]*Could not install from "\S+missing\.tgz" as it does not exist/,
  );
});

it("refuses a pnpm other than the one package.json pins, naming both versions", () => {
  const bin = mkdtempSync(path.join(directory, "bin-"));
  writeFileSync(path.join(bin, "pnpm"), "#!/bin/sh\necho 12.6.0\n");
  chmodSync(path.join(bin, "pnpm"), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${saved ?? ""}`;
  try {
    expect(() => pinnedPnpm()).toThrow(
      /^pnpm 12\.6\.0 runs here, but package\.json pins pnpm@\d+\.\d+\.\d+,/,
    );
  } finally {
    process.env.PATH = saved;
  }
  expect(() => pinnedPnpm()).not.toThrow();
});

it("runs an app created from the packed packages, with a module installed from its tarball and one in its own folder, to its first frame", async () => {
  const project = packedApp(directory);
  const cli = packedCli(project);
  const { linked } = await devShell(project, "android");
  expect(
    linked.packages.map(({ name, namespace }) => [name, namespace]),
  ).toEqual([
    ["app", "com.example.clock"],
    ["greeter", "com.example.greeter"],
  ]);
  const child = spawn(
    process.execPath,
    [cli, "dev", "headless", "--port", "0"],
    { cwd: project, stdio: ["ignore", "pipe", "pipe"] },
  );
  try {
    const port = await new Promise<string>((resolve, reject) => {
      let output = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (chunk: Uint8Array) => {
          output += String(chunk);
          const found = /Local:\s+http:\/\/localhost:(\d+)\//.exec(output);
          if (found?.[1] != null && output.includes("headless connected"))
            resolve(found[1]);
        });
      child.once("exit", (code) => {
        reject(new Error(`the dev server exited with ${code}:\n${output}`));
      });
    });
    let painted = "";
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        const { stdout } = await execFileAsync(
          process.execPath,
          [cli, "drive", "eval", PAINTED, "--on", "headless", "--port", port],
          { cwd: project, encoding: "utf8" },
        );
        painted = stdout.trim();
      } catch (error) {
        painted = String(error);
      }
      if (painted.startsWith(`"`) && painted !== `"not painted"`) break;
      await delay(500);
    }
    expect(painted).toBe(
      `"Welcome to Nativium | Hello, Ada, from the web | Hello, Bo, from the web"`,
    );
  } finally {
    child.kill();
  }
}, 300_000);
