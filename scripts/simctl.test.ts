import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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

it.skipIf(process.platform === "win32")(
  "boots the run's clone again after CoreSimulatorService drops it, then retries",
  () => {
    const scratch = mkdtempSync(path.join(os.tmpdir(), "nativium-simctl-"));
    scratches.push(scratch);
    const bin = path.join(scratch, "bin");
    mkdirSync(bin);
    const log = path.join(scratch, "calls");
    writeFileSync(
      path.join(bin, "xcrun"),
      `#!/bin/sh\necho "$*" >> ${log}\nif [ "$2" = install ] && [ ! -f ${log}.booted ]; then echo "Connection interrupted" >&2; exit 1; fi\nif [ "$2" = bootstatus ]; then touch ${log}.booted; fi\n`,
    );
    chmodSync(path.join(bin, "xcrun"), 0o755);
    process.env.PATH = `${bin}:${PATH ?? ""}`;
    const clone = process.env.SN_SIMULATOR_UDID;
    process.env.SN_SIMULATOR_UDID = "SN-CLONE";
    try {
      simctl(["install", "SN-CLONE", "App.app"]);
    } finally {
      if (clone == null) delete process.env.SN_SIMULATOR_UDID;
      else process.env.SN_SIMULATOR_UDID = clone;
    }
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
      "simctl install SN-CLONE App.app",
      "simctl bootstatus SN-CLONE -b",
      "simctl install SN-CLONE App.app",
    ]);
  },
);
