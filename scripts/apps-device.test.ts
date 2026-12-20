import { execFile } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { startDev } from "./device.ts";

const root = path.resolve(import.meta.dirname, "..");
const execFileAsync = promisify(execFile);

function tail(text: string): string {
  return text.trim().split("\n").slice(-30).join("\n");
}

async function suite(): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      ["scripts/apps-device.ts", "--platform", "headless", "counter"],
      { cwd: root, maxBuffer: 64 * 1024 * 1024 },
    );
    return stdout;
  } catch (error) {
    const { code, stdout, stderr } = error as {
      code: number | null;
      stdout: string;
      stderr: string;
    };
    throw new Error(
      `the counter suite exited with ${code}\nstdout:\n${tail(stdout)}\nstderr:\n${tail(stderr)}`,
      { cause: error },
    );
  }
}

it("runs two copies of a suite at once on one host", async () => {
  const first = suite();
  await delay(2000);
  const outputs = await Promise.all([first, suite()]);
  for (const output of outputs) {
    expect(output).toContain("counter dev ok");
    expect(output).toContain("counter release ok");
  }
}, 240_000);

it("starts two dev servers for one app at once, each on a port the system chose", async () => {
  const servers = await Promise.all([
    startDev("apps/counter", { launch: ["headless"] }),
    startDev("apps/counter", { launch: ["headless"] }),
  ]);
  try {
    const [first, second] = servers;
    expect(first.port).not.toBe(second.port);
    for (const server of servers)
      expect(
        await server.drive("eval", [
          "document.querySelector('h1').textContent",
        ]),
      ).toBe("Counter");
  } finally {
    await Promise.all(servers.map(async (server) => server.close()));
  }
}, 240_000);
