import type { Buffer } from "node:buffer";
import type { AddressInfo } from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it } from "vitest";
import { findServer, recordServer, takenPort } from "nativium/internal/servers";

it("finds the dev server that is still running after another one stops", () => {
  const root = mkdtempSync(path.join(tmpdir(), "sn-servers-"));
  const nested = path.join(root, "src", "lib");
  mkdirSync(nested, { recursive: true });
  try {
    expect(() => findServer(nested)).toThrow("no dev server is running here");
    const first = recordServer(root, "http://localhost:5391/");
    const second = recordServer(root, "http://localhost:5392/");
    expect(findServer(nested)).toEqual({ root, url: "http://localhost:5392/" });
    second();
    expect(findServer(nested)).toEqual({ root, url: "http://localhost:5391/" });
    const exited = spawnSync(process.execPath, ["-e", ""]).pid;
    recordServer(root, "http://localhost:5393/", exited);
    expect(findServer(root).url).toBe("http://localhost:5391/");
    first();
    expect(() => findServer(root)).toThrow("no dev server is running here");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("names the process that already listens on a dev port", async () => {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  try {
    expect(await takenPort(port)).toMatch(
      new RegExp(
        String.raw`^port ${port} is already in use by process ${process.pid} \(.+\); stop it or pass another --port$`,
      ),
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  expect(await takenPort(port)).toBeNull();
});

it("stops a dev server whose parent process was killed", async () => {
  const servers = new URL("../src/servers.ts", import.meta.url).href;
  const child = `import { stopWithParent } from ${JSON.stringify(servers)};
stopWithParent(() => process.exit(0));
console.log(process.pid);
setInterval(() => {}, 1000);`;
  const parent = spawn(
    process.execPath,
    [
      "-e",
      `const { spawn } = require("node:child_process");
spawn(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(child)}], { stdio: ["ignore", "inherit", "ignore"] });
setInterval(() => {}, 1000);`,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const [line] = (await once(parent.stdout, "data")) as [Buffer];
  const pid = Number(String(line).trim());
  parent.kill("SIGKILL");
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline && isAlive(pid)) await delay(200);
  expect(isAlive(pid)).toBe(false);
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
