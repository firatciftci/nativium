import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, expect, it } from "vitest";
import { simctl } from "./simctl.ts";

const PATH = process.env.PATH;
const scratches: Array<string> = [];

afterEach(() => {
  process.env.PATH = PATH;
  for (const scratch of scratches.splice(0))
    rmSync(scratch, { recursive: true, force: true });
});

it.skipIf(process.platform === "win32")(
  "stops a simctl call that runs over its time limit",
  () => {
    const scratch = mkdtempSync(path.join(os.tmpdir(), "nativium-simctl-"));
    scratches.push(scratch);
    const bin = path.join(scratch, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "xcrun"), "#!/bin/sh\nexec sleep 60\n");
    chmodSync(path.join(bin, "xcrun"), 0o755);
    process.env.PATH = `${bin}:${PATH ?? ""}`;
    const started = Date.now();
    expect(() =>
      simctl(["spawn", "SN-FAKE", "notifyutil", "-w", "never"], 1),
    ).toThrow("xcrun simctl spawn SN-FAKE notifyutil -w never ran over 1 s");
    expect(Date.now() - started).toBeLessThan(10_000);
  },
);
