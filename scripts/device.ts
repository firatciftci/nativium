import type { Buffer } from "node:buffer";
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import type { Op } from "#core/dev/protocol";
import { Controller } from "#core/dev/controller";
import { adbPath, emulator } from "./adb.ts";
import { simctl } from "./simctl.ts";

type Target = {
  platform: "ios" | "android";
  name: string;
  udid?: string | undefined;
  serial?: string | undefined;
};

const root = path.resolve(import.meta.dirname, "..");
const cli = path.join(root, "packages/cli/src/cli.ts");
export const LAB_READY = 'document.querySelector(".status") != null';

export function target(): Target {
  const name = process.env.SN_DEVICE;
  const udid = process.env.SN_SIMULATOR_UDID;
  const serial = process.env.ANDROID_SERIAL;
  if (name == null || (udid == null && serial == null))
    throw new Error(
      "run this under heavy.ts with --device, which sets SN_DEVICE and SN_SIMULATOR_UDID or ANDROID_SERIAL",
    );
  return serial == null
    ? { platform: "ios", name, udid }
    : { platform: "android", name, serial: emulator(serial) };
}

export function screenshot(device: Target): Buffer {
  if (device.platform === "android")
    return execFileSync(
      adbPath(),
      ["-s", device.serial ?? "", "exec-out", "screencap", "-p"],
      { maxBuffer: 1 << 28, timeout: 60_000 },
    );
  const folder = mkdtempSync(path.join(os.tmpdir(), "nativium-shot-"));
  const file = path.join(folder, "screen.png");
  try {
    simctl(["io", device.udid ?? "", "screenshot", "--type=png", file], 60);
    return readFileSync(file);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const bound = probe.address();
  probe.close();
  return typeof bound === "object" && bound != null ? bound.port : 0;
}

export async function isEventually(
  isDone: () => Promise<boolean> | boolean,
  timeout = 120_000,
): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await isDone()) return true;
    } catch (error) {
      if (String(error).includes("the dev server exited")) throw error;
    }
    await delay(250);
  }
  return false;
}

export type Dev = {
  url: string;
  port: number;
  child: ChildProcess;
  output: () => string;
  drive: (op: Op, args?: Array<string>, on?: string) => Promise<unknown>;
  driveText: (op: Op, args?: Array<string>, on?: string) => Promise<string>;
  close: () => Promise<void>;
};

export async function startDev(
  app: string,
  {
    launch = [],
    on,
    port,
    env = {},
    command = cli,
    timeout = 900_000,
    ready,
  }: {
    launch?: Array<string>;
    on?: string;
    port?: number;
    env?: Record<string, string>;
    command?: string;
    timeout?: number;
    ready?: string;
  } = {},
): Promise<Dev> {
  const [platform] = launch;
  if (command === cli && (platform === "ios" || platform === "android"))
    execFileSync(
      process.execPath,
      [
        path.join(root, `scripts/build-dev-${platform}.ts`),
        path.resolve(root, app),
      ],
      { cwd: root, stdio: ["ignore", "inherit", "inherit"] },
    );
  const chosen = port ?? (await freePort());
  const child = spawn(
    process.execPath,
    [
      command,
      "dev",
      ...launch,
      ...(on == null ? [] : ["--on", on]),
      "--port",
      String(chosen),
    ],
    {
      cwd: path.resolve(root, app),
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const chunks: Array<string> = [];
  const output = () => chunks.join("");
  const url = `http://localhost:${chosen}/`;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`the dev server didn't start:\n${output()}`));
    }, timeout);
    const exited = (code: number | null) => {
      clearTimeout(timer);
      reject(new Error(`the dev server exited with ${code}:\n${output()}`));
    };
    child.once("exit", exited);
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk: Uint8Array) => {
        chunks.push(String(chunk));
        process.stderr.write(chunk);
        if (!/Local:\s+http:\/\/[^\s:]+:\d+\//.test(output())) return;
        clearTimeout(timer);
        child.off("exit", exited);
        if (output().includes(`:${chosen}/`)) resolve();
        else
          reject(
            new Error(
              `the dev server didn't take port ${chosen}:\n${output()}`,
            ),
          );
      });
  });
  const controller = await Controller.connect(url);
  const drive = async (
    op: Op,
    args: Array<string> = [],
    device: string | undefined = platform,
  ) => {
    if (child.exitCode != null)
      throw new Error(
        `the dev server exited with ${child.exitCode}:\n${output().slice(-2000)}`,
      );
    return controller.drive(op, args, device);
  };
  if (
    ready != null &&
    !(await isEventually(
      async () => (await drive("eval", [ready])) === true,
      300_000,
    ))
  ) {
    controller.close();
    child.kill("SIGKILL");
    throw new Error(
      `the app never got ready (${ready}):\n${output().slice(-2000)}`,
    );
  }
  return {
    url,
    port: chosen,
    child,
    output,
    drive,
    driveText: async (op, args, device) =>
      JSON.stringify(await drive(op, args, device), null, 2),
    close: async () => {
      controller.close();
      if (child.exitCode != null) return;
      const exited = new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
      });
      child.kill("SIGINT");
      if ((await Promise.race([exited, delay(10_000, "late")])) === "late")
        child.kill("SIGKILL");
    },
  };
}
