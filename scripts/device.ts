import type { Buffer } from "node:buffer";
import type { ChildProcess } from "node:child_process";
import type { Server } from "node:net";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import type { Op } from "#core/dev/protocol";
import { Controller } from "#core/dev/controller";
import { shareNewToken } from "#core/dev/token";
import type { Excuse } from "./app-errors.ts";
import { adbPath, emulator } from "./adb.ts";
import { judgeAppErrors } from "./app-errors.ts";
import { knownLoss, lossDuring } from "./device-health.ts";
import { InfraError } from "./infra.ts";
import { leased, simctl } from "./simctl.ts";

type Target = {
  platform: "ios" | "android";
  name: string;
  udid?: string | undefined;
  serial?: string | undefined;
};

shareNewToken();

const root = path.resolve(import.meta.dirname, "..");
const cli = path.join(root, "packages/cli/src/cli.ts");

export const LAB_READY = 'document.querySelector(".status") != null';

export function target(): Target {
  const name = process.env.SN_DEVICE;
  const udid = leased(process.env.SN_SIMULATOR_UDID);
  const serial = process.env.ANDROID_SERIAL;
  if (name == null || (udid == null && serial == null))
    throw new Error(
      "run this through pnpm device, which sets SN_DEVICE and SN_SIMULATOR_UDID or ANDROID_SERIAL",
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

export const LOCAL_URL = /Local:\s+(http:\/\/[^\s:]+:(\d+)\/)/;

export async function listen(server: Server, host?: string): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port: 0, host }, resolve);
  });
  const bound = server.address();
  if (bound == null || typeof bound !== "object")
    throw new Error("the server has no port");
  return bound.port;
}

export function listeningPort(pid: number): number {
  const ports = new Set<number>();
  const pending = [pid];
  for (let id = pending.pop(); id != null; id = pending.pop()) {
    try {
      const listed = execFileSync(
        "lsof",
        ["-nP", "-a", "-p", String(id), "-iTCP", "-sTCP:LISTEN", "-Fn"],
        { encoding: "utf8" },
      );
      for (const [, port] of listed.matchAll(/^n.*:(\d+)$/gm))
        ports.add(Number(port));
    } catch {}
    try {
      const children = execFileSync("pgrep", ["-P", String(id)], {
        encoding: "utf8",
      });
      for (const child of children.split("\n"))
        if (child !== "") pending.push(Number(child));
    } catch {}
  }
  if (ports.size !== 1)
    throw new Error(
      `process ${pid} listens on ${ports.size === 0 ? "no port" : [...ports].join(", ")}, not one port`,
    );
  return [...ports][0] ?? 0;
}

export function ranUnits(due: Array<string>, judged: Array<string>): string {
  const count = (names: Array<string>, unit: string): number =>
    names.filter((name) => name === unit).length;
  const ran = [...new Set(due)].filter(
    (unit) => count(judged, unit) === count(due, unit),
  );
  return `ran units: ${ran.join(" ")}`;
}

export function suiteExit(
  verdicts: ReadonlyArray<readonly [string, boolean]>,
): number {
  return verdicts.length > 0 && verdicts.every(([, isPassing]) => isPassing)
    ? 0
    : 1;
}

export async function isEventually(
  isDone: () => Promise<boolean> | boolean,
  timeout = 120_000,
  {
    hasFailed = () => false,
    grace = 30_000,
  }: { hasFailed?: () => boolean; grace?: number } = {},
): Promise<boolean> {
  let deadline = Date.now() + timeout;
  let hasCut = false;
  while (Date.now() < deadline) {
    try {
      if (await isDone()) return true;
    } catch (error) {
      if (
        error instanceof InfraError ||
        String(error).includes("the dev server exited")
      )
        throw error;
    }
    if (!hasCut && hasFailed()) {
      hasCut = true;
      deadline = Math.min(deadline, Date.now() + grace);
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
  excuse: (why: string) => () => void;
  close: () => Promise<void>;
};

const judges = new Set<() => void>();
const failed = new Set<string>();

process.on("exit", (code) => {
  for (const judge of judges) judge();
  if (code === 0 && failed.size > 0) process.exitCode = 1;
});

export async function startDev(
  app: string,
  {
    launch = [],
    on,
    env = {},
    command = cli,
    timeout = 900_000,
    ready,
  }: {
    launch?: Array<string>;
    on?: string;
    env?: Record<string, string>;
    command?: string;
    timeout?: number;
    ready?: string;
  } = {},
): Promise<Dev> {
  const [platform] = launch;
  const marks = [Date.now()];
  if (command === cli && (platform === "ios" || platform === "android"))
    execFileSync(
      process.execPath,
      [
        path.join(root, `scripts/build-dev-${platform}.ts`),
        path.resolve(root, app),
      ],
      { cwd: root, stdio: ["ignore", "inherit", "inherit"] },
    );
  marks.push(Date.now());
  const child = spawn(
    process.execPath,
    [
      command,
      "dev",
      ...launch,
      ...(on == null ? [] : ["--on", on]),
      "--port",
      "0",
    ],
    {
      cwd: path.resolve(root, app),
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const chunks: Array<string> = [];
  const output = () => chunks.join("");
  const excuses: Array<Excuse> = [];
  const errors = () => judgeAppErrors(output(), { platform, excuses });
  const judge = () => {
    judges.delete(judge);
    const { counted, noted } = errors();
    for (const line of [...noted, ...counted])
      process.stdout.write(`${path.basename(app)}: ${line}\n`);
    for (const line of counted) failed.add(line);
  };
  judges.add(judge);
  const local = await new Promise<RegExpExecArray>((resolve, reject) => {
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
        const found = LOCAL_URL.exec(output());
        if (found == null) return;
        clearTimeout(timer);
        child.off("exit", exited);
        resolve(found);
      });
  });
  const [, url = "", port = "0"] = local;
  marks.push(Date.now());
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
    const known = knownLoss();
    if (known != null) throw known;
    try {
      return await controller.drive(op, args, device);
    } catch (error) {
      throw lossDuring(`drive ${op}`) ?? error;
    }
  };
  if (
    ready != null &&
    !(await isEventually(
      async () => (await drive("eval", [ready])) === true,
      300_000,
      { hasFailed: () => errors().counted.length > 0 },
    ))
  ) {
    controller.close();
    child.kill("SIGKILL");
    throw (
      lossDuring("startup") ??
      new Error(`the app never got ready (${ready}):\n${output().slice(-2000)}`)
    );
  }
  marks.push(Date.now());
  const [begin = 0, installed = 0, served = 0, readied = 0] = marks;
  process.stderr.write(
    `startDev ${path.basename(app)}: install ${Math.round((installed - begin) / 1000)} s, server ${Math.round((served - installed) / 1000)} s, app ready ${Math.round((readied - served) / 1000)} s\n`,
  );
  return {
    url,
    port: Number(port),
    child,
    output,
    drive,
    driveText: async (op, args, device) =>
      JSON.stringify(await drive(op, args, device), null, 2),
    excuse: (why) => {
      const excuse = { from: output().length, to: Infinity, why };
      excuses.push(excuse);
      return () => {
        excuse.to = output().length;
      };
    },
    close: async () => {
      await delay(500);
      judge();
      controller.close();
      if (child.exitCode != null) return;
      const exited = new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
      });
      child.kill("SIGINT");
      if (
        (await Promise.race([
          exited,
          delay(10_000, "late", { ref: false }),
        ])) === "late"
      )
        child.kill("SIGKILL");
    },
  };
}
