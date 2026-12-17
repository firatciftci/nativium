#!/usr/bin/env node
import type { Rect } from "@nativium/core/internal/a11y";
import type { AppConfig } from "@nativium/core/internal/build";
import type { DevServer } from "@nativium/vite/integration";
import {
  Controller,
  HeadlessHost,
  isOp,
  OPS,
} from "@nativium/core/internal/dev";
import { nativeApi } from "@nativium/vite/integration";
import { findRunner } from "@nativium/vite/internal/integrations";
import { create } from "create-nativium";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs, promisify } from "node:util";
import { createServer } from "vite";
import type { Shell } from "./build.ts";
import type { NativeDevice, Platform } from "./devices.ts";
import type { NativePlatform } from "./hosts.ts";
import { buildAndroidDevApp } from "./android.ts";
import { build, devAppId, devShell, update } from "./build.ts";
import { OPTIONS, usage } from "./commands.ts";
import {
  client,
  isPlatform,
  launches,
  nativeDevices,
  PLATFORMS,
  targets,
} from "./devices.ts";
import { DEV_APP, host } from "./hosts.ts";
import { buildIosDevApp } from "./ios.ts";
import { hasNativeCode, link } from "./link.ts";
import { findServer, recordServer } from "./servers.ts";
import { rebuildCommand } from "./stamp.ts";
import { screenshot, verify } from "./verify.ts";
import { WebDevice } from "./web.ts";

type Tree = {
  tag: string;
  class?: string;
  label?: string;
  text?: string;
  rect?: Rect;
  children?: Array<Tree>;
};

const NATIVE: Array<NativePlatform> = ["ios", "android"];
const run = promisify(execFile);

async function stdout(command: string, args: Array<string>): Promise<string> {
  const { stdout } = await run(command, args);
  return stdout;
}

async function resolveTargets(
  controller: Controller,
  on: Array<string>,
): Promise<Array<string>> {
  return targets(on, on.length === 0 ? [] : await controller.devices(), stdout);
}

async function exit(): Promise<never> {
  if (process.stdout.writableNeedDrain) await once(process.stdout, "drain");
  process.exit(0);
}

function print(text: string): void {
  process.stdout.write(`${text}\n`);
}

function projectApps(root: string): Array<string> {
  try {
    const linked = link(root);
    return NATIVE.map((platform) => devAppId(root, platform, linked));
  } catch {
    return [];
  }
}

function server(port: string | undefined): { root: string; url: string } {
  if (port != null)
    return { root: process.cwd(), url: `http://localhost:${port}/` };
  return findServer(process.cwd());
}

function formatTree(node: Tree, depth = 0): Array<string> {
  const rect = node.rect;
  const box =
    rect == null
      ? ""
      : ` [${[rect.x, rect.y, rect.width, rect.height].map((value) => Math.round(value * 100) / 100).join(" ")}]`;
  const name = `${node.tag}${node.class == null ? "" : `.${node.class.replaceAll(/\s+/g, ".")}`}`;
  const label = node.label == null ? "" : ` aria-label="${node.label}"`;
  const text = node.text == null ? "" : ` "${node.text}"`;
  return [
    `${"  ".repeat(depth)}${name}${box}${label}${text}`,
    ...(node.children ?? []).flatMap((child) => formatTree(child, depth + 1)),
  ];
}

async function output(command: string, args: Array<string>): Promise<string> {
  try {
    const { stdout } = await run(command, args);
    return stdout.trim();
  } catch {
    return "";
  }
}

async function ensureDevApp(
  platform: NativePlatform,
  shell: Shell,
  device: string,
  installed: string,
  install: (app: string) => Promise<unknown>,
): Promise<void> {
  if (installed === shell.stamp) return;
  const { checkout } = host(platform);
  if (checkout != null) {
    const app = hasNativeCode(shell.linked)
      ? path.relative(checkout, shell.root)
      : undefined;
    throw new Error(
      `the dev app on ${device} ${installed === "" ? "is missing or predates source stamps" : "was built from older core, host, or app native sources"}; rebuild it with \`${rebuildCommand(platform, device, app)}\``,
    );
  }
  print(`Building the dev app for ${device}`);
  await install(
    platform === "ios"
      ? await buildIosDevApp(shell)
      : buildAndroidDevApp(shell),
  );
}

async function iosStamp(udid: string, id: string): Promise<string> {
  const container = await output("xcrun", [
    "simctl",
    "get_app_container",
    udid,
    id,
    "app",
  ]);
  if (container === "") return "";
  return output("plutil", [
    "-extract",
    "nativiumSourceStamp",
    "raw",
    path.join(container, "Info.plist"),
  ]);
}

async function androidStamp(serial: string, id: string): Promise<string> {
  const dump = await output("adb", [
    "-s",
    serial,
    "shell",
    "dumpsys",
    "package",
    id,
  ]);
  return /versionName=(\S+)/.exec(dump)?.[1] ?? "";
}

async function launchIos(
  url: string,
  device: NativeDevice,
  config: AppConfig,
): Promise<void> {
  if (!device.running) await run("xcrun", ["simctl", "boot", device.id]);
  const shell = await devShell(process.cwd(), "ios", config);
  await ensureDevApp(
    "ios",
    shell,
    device.name,
    await iosStamp(device.id, shell.id),
    async (app) => run("xcrun", ["simctl", "install", device.id, app]),
  );
  await run("xcrun", [
    "simctl",
    "launch",
    "--terminate-running-process",
    device.id,
    shell.id,
    "-nativiumServer",
    url,
  ]);
}

async function launchAndroid(
  url: string,
  device: NativeDevice,
  config: AppConfig,
): Promise<void> {
  const { port } = new URL(url);
  const serial = device.id;
  const shell = await devShell(process.cwd(), "android", config);
  await ensureDevApp(
    "android",
    shell,
    device.name,
    await androidStamp(serial, shell.id),
    async (app) => run("adb", ["-s", serial, "install", "-r", app]),
  );
  await run("adb", ["-s", serial, "reverse", `tcp:${port}`, `tcp:${port}`]);
  await run("adb", [
    "-s",
    serial,
    "shell",
    "am",
    "start",
    "-S",
    "-n",
    `${shell.id}/${DEV_APP}.DevActivity`,
    "--es",
    "nativiumServer",
    url,
    "--es",
    "nativiumDevice",
    device.name,
  ]);
}

function platformsOf(names: Array<string>): Set<Platform> {
  const platforms = new Set<Platform>();
  for (const name of names) {
    if (!isPlatform(name))
      throw new Error(
        `unknown platform ${name}; one of: ${PLATFORMS.join(", ")}`,
      );
    platforms.add(name);
  }
  return platforms;
}

async function serveVite(
  root: string,
  port: string | undefined,
): Promise<DevServer> {
  const server = await createServer({
    root,
    mode: "development",
    ...(port != null && { server: { port: Number(port) } }),
  });
  await server.listen();
  server.printUrls();
  const origin = server.resolvedUrls?.local[0];
  if (origin == null) {
    await server.close();
    throw new Error("the dev server has no local address");
  }
  return {
    origin,
    api: nativeApi(server.config.plugins) ?? { app: {}, config: {} },
    close: async () => server.close(),
  };
}

async function dev(
  names: Array<string>,
  on: Array<string>,
  port: string | undefined,
): Promise<void> {
  const platforms = platformsOf(names);
  const native = NATIVE.filter((platform) => platforms.has(platform));
  const devices =
    on.length > 0 || native.length > 0
      ? launches(
          await nativeDevices(stdout, on.length === 0 ? native : NATIVE),
          native,
          on,
        )
      : [];
  const root = process.cwd();
  const runner = await findRunner(root);
  const server =
    runner == null
      ? await serveVite(root, port)
      : await runner.dev(root, {
          port: port == null ? undefined : Number(port),
        });
  if (runner != null) print(`  ➜  Local:   ${server.origin}`);
  const url = server.origin;
  const headless = platforms.has("headless") ? new HeadlessHost(url) : null;
  const web = platforms.has("web") ? new WebDevice(url) : null;
  let forget: (() => void) | null = null;
  const close = async (): Promise<void> => {
    forget?.();
    headless?.close();
    await web?.close();
    await server.close();
  };
  try {
    forget = recordServer(root, url);
    await headless?.start();
    await web?.start();
    for (const device of devices)
      await (device.platform === "ios"
        ? launchIos(url, device, server.api.config)
        : launchAndroid(url, device, server.api.config));
  } catch (error) {
    await close();
    throw error;
  }
  const stop = async (): Promise<void> => {
    await close();
    process.exit(0);
  };
  process.once("SIGINT", () => void stop());
  process.once("SIGTERM", () => void stop());
}

function pickedFile(file: string): string {
  const resolved = path.resolve(file);
  return JSON.stringify({
    name: path.basename(resolved),
    path: resolved,
    data: readFileSync(resolved).toString("base64"),
  });
}

async function drive(
  op: string,
  args: Array<string>,
  on: Array<string>,
  out = "screenshot.png",
  port?: string,
): Promise<void> {
  if (!isOp(op))
    throw new Error(`unknown operation ${op}; one of: ${OPS.join(", ")}`);
  if (on.length > 1) throw new Error("drive takes one --on");
  const { root, url } = server(port);
  const controller = await Controller.connect(url);
  try {
    const [named] = await resolveTargets(controller, on);
    const target = client(await controller.devices(), named, projectApps(root));
    if (op === "screenshot") {
      const file = path.resolve(out);
      writeFileSync(file, await screenshot(controller, target, args));
      print(file);
      return;
    }
    const value = await controller.drive(
      op,
      op === "pick" ? args.map((file) => pickedFile(file)) : args,
      target,
    );
    if (op === "tree") {
      print(formatTree(value as Tree).join("\n"));
    } else {
      print(JSON.stringify(value, null, 2));
    }
  } finally {
    controller.close();
  }
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: OPTIONS,
  });
  const [command, ...rest] = positionals;
  if (command == null || values.help) {
    print(usage());
    return command == null && !values.help ? 1 : 0;
  }
  switch (command) {
    case "dev": {
      await dev(rest, values.on ?? [], values.port);
      return 0;
    }
    case "devices": {
      const controller = await Controller.connect(server(values.port).url);
      const devices = await controller.devices();
      for (const device of devices)
        print(`${device.name} (${device.platform})`);
      controller.close();
      return 0;
    }
    case "drive": {
      const [op = "", ...args] = rest;
      await drive(op, args, values.on ?? [], values.out, values.port);
      return 0;
    }
    case "build": {
      const outputs = await build(rest[0], {
        simulator: values.simulator,
        team: values.team,
        driver: values.driver,
      });
      for (const output of outputs) print(output);
      return exit();
    }
    case "update": {
      if (values.key == null)
        throw new Error("usage: nativium update --key <file>");
      print(await update(readFileSync(values.key, "utf8"), values.driver));
      return exit();
    }
    case "create": {
      const [directory] = rest;
      if (directory == null)
        throw new Error("usage: nativium create <directory>");
      process.stdout.write(
        create(directory, {
          template: values.template,
          tailwind: values.tailwind,
          ui: values.ui,
        }),
      );
      return 0;
    }
    case "verify": {
      const { root, url } = server(values.port);
      const controller = await Controller.connect(url);
      const problems = await verify(
        controller,
        root,
        await resolveTargets(controller, values.on ?? []),
        projectApps(root),
      );
      controller.close();
      return problems === 0 ? 0 : 1;
    }
    default: {
      print(usage());
      return 1;
    }
  }
}

try {
  const code = await main();
  if (code !== 0) process.exitCode = code;
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
