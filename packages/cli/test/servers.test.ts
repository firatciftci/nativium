import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, it } from "vitest";
import { findServer, recordServer } from "nativium/internal/servers";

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
