import type { Buffer } from "node:buffer";
import { execFile, spawn } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const XCRUN = `#!/bin/sh
case "$2" in
  list) printf '{"devices":{"runtime":[{"udid":"SN-FAKE","name":"sn-fake","state":"%s"}]}}' "$(cat "$SN_FAKE_STATE")" ;;
  boot) echo Booted > "$SN_FAKE_STATE"; echo boot >> "$SN_FAKE_LOG" ;;
  bootstatus) echo bootstatus >> "$SN_FAKE_LOG"; grep -q boot "$SN_FAKE_LOG" || sleep 60 ;;
esac
`;

async function onFakeSimulator(
  state: string,
): Promise<{ seen: string; calls: string }> {
  const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
  const bin = path.join(home, "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "xcrun"), XCRUN);
  chmodSync(path.join(bin, "xcrun"), 0o755);
  const stateFile = path.join(home, "state");
  const log = path.join(home, "log");
  writeFileSync(stateFile, state);
  writeFileSync(log, "");
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "scripts/heavy.ts",
      "--device=sn-fake",
      "sh",
      "-c",
      'echo "$SN_SIMULATOR_UDID $(cat "$SN_FAKE_STATE")"',
    ],
    {
      cwd: root,
      timeout: 20_000,
      env: {
        ...process.env,
        HOME: home,
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        SN_HEAVY_LOCK: "held",
        SN_FAKE_STATE: stateFile,
        SN_FAKE_LOG: log,
      },
    },
  );
  return { seen: stdout.trim(), calls: readFileSync(log, "utf8") };
}

it("names a holder that has kept its budget for over 30 minutes while it waits", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
  const holders = path.join(home, ".cache", "nativium", "heavy");
  mkdirSync(holders, { recursive: true });
  const holder = spawn("sleep", ["60"], { stdio: "ignore" });
  const file = path.join(holders, String(holder.pid));
  writeFileSync(`${file}.protocol`, "4");
  writeFileSync(file, "1000");
  const since = new Date(Date.now() - 31 * 60_000);
  utimesSync(file, since, since);
  const waiter = spawn(
    process.execPath,
    ["scripts/heavy.ts", "--mem=500", "true"],
    {
      cwd: root,
      env: {
        ...process.env,
        HOME: home,
        SN_HEAVY_LOCK: undefined,
        SN_HEAVY_MEMORY: "1000",
      },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  try {
    const report = await new Promise<string>((resolve, reject) => {
      let text = "";
      waiter.stderr.on("data", (chunk: Buffer) => {
        text += chunk.toString("utf8");
        const line = /^heavy: pid .* has held .*$/m.exec(text)?.[0];
        if (line != null) resolve(line);
      });
      waiter.on("exit", () => reject(new Error(text)));
      setTimeout(() => reject(new Error(text)), 20_000);
    });
    expect(report).toContain(`pid ${holder.pid}`);
    expect(report).toContain("has held 1000 MB for 31 min: sleep 60");
  } finally {
    waiter.kill("SIGKILL");
    holder.kill("SIGKILL");
  }
}, 30_000);

it("waits beside a holder whose heavy.ts has no arrival queue and names it", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
  const holders = path.join(home, ".cache", "nativium", "heavy");
  mkdirSync(holders, { recursive: true });
  const holder = spawn("sleep", ["60"], { stdio: "ignore" });
  writeFileSync(path.join(holders, `${holder.pid}.protocol`), "3");
  writeFileSync(path.join(holders, String(holder.pid)), "1000");
  const waiter = spawn(
    process.execPath,
    ["scripts/heavy.ts", "--mem=500", "echo", "ran"],
    {
      cwd: root,
      env: {
        ...process.env,
        HOME: home,
        SN_HEAVY_LOCK: undefined,
        SN_HEAVY_MEMORY: "1000",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  try {
    let text = "";
    waiter.stderr.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
    });
    let ran = "";
    waiter.stdout.on("data", (chunk: Buffer) => {
      ran += chunk.toString("utf8");
    });
    const exited = new Promise<number | null>((resolve) => {
      waiter.on("exit", resolve);
    });
    await delay(3000);
    expect(text).toContain(`heavy: pid ${holder.pid}`);
    expect(text).toContain("runs a heavy.ts without the arrival queue");
    expect(ran).toBe("");
    holder.kill("SIGKILL");
    expect(await exited).toBe(0);
    expect(ran.trim()).toBe("ran");
  } finally {
    waiter.kill("SIGKILL");
    holder.kill("SIGKILL");
  }
}, 30_000);

it("admits jobs in arrival order, so a small job waits behind a large one", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "nativium-heavy-"));
  const holders = path.join(home, ".cache", "nativium", "heavy");
  mkdirSync(holders, { recursive: true });
  const holder = spawn("sleep", ["60"], { stdio: "ignore" });
  writeFileSync(path.join(holders, `${holder.pid}.protocol`), "4");
  writeFileSync(path.join(holders, String(holder.pid)), "1000");
  const order: Array<string> = [];
  const job = (budget: number, name: string) => {
    const child = spawn(
      process.execPath,
      ["scripts/heavy.ts", `--mem=${budget}`, "echo", name],
      {
        cwd: root,
        env: {
          ...process.env,
          HOME: home,
          SN_HEAVY_LOCK: undefined,
          SN_HEAVY_MEMORY: "2000",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const done = new Promise<void>((resolve) => {
      child.stdout.on("data", (chunk: Buffer) => {
        order.push(chunk.toString("utf8").trim());
      });
      child.on("exit", () => resolve());
    });
    const waiting = new Promise<void>((resolve) => {
      child.stderr.on("data", (chunk: Buffer) => {
        if (chunk.toString("utf8").includes("heavy: waiting")) resolve();
      });
    });
    return { child, done, waiting };
  };
  const large = job(2000, "large");
  try {
    await large.waiting;
    const small = job(500, "small");
    try {
      await Promise.race([small.waiting, small.done]);
      await delay(3000);
      expect(order).toEqual([]);
      holder.kill("SIGKILL");
      await Promise.all([large.done, small.done]);
      expect(order).toEqual(["large", "small"]);
    } finally {
      small.child.kill("SIGKILL");
    }
  } finally {
    large.child.kill("SIGKILL");
    holder.kill("SIGKILL");
  }
}, 30_000);

it.runIf(process.platform === "darwin")(
  "boots a shut-down simulator before the command runs",
  async () => {
    expect(await onFakeSimulator("Shutdown")).toEqual({
      seen: "SN-FAKE Booted",
      calls: "boot\nbootstatus\n",
    });
  },
  30_000,
);

it.runIf(process.platform === "darwin")(
  "skips bootstatus on a booted simulator, where it can hang",
  async () => {
    expect(await onFakeSimulator("Booted")).toEqual({
      seen: "SN-FAKE Booted",
      calls: "",
    });
  },
  30_000,
);
