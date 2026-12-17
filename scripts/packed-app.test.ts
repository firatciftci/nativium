import { execFile, spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { afterAll, expect, it } from "vitest";
import { packedApp, packedCli } from "./packed-app.ts";

const directory = realpathSync(
  mkdtempSync(path.join(tmpdir(), "sn-packed-app-")),
);
const execFileAsync = promisify(execFile);
const PAINTED = `performance.getEntriesByName("first-contentful-paint").length > 0 ? ["h1", "#greeting", "#inline"].map((selector) => document.querySelector(selector)?.textContent).join(" | ") : "not painted"`;

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

it("runs an app created from the packed packages, with a module installed from its tarball and one in its own folder, to its first frame", async () => {
  const project = packedApp(directory);
  const cli = packedCli(project);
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
