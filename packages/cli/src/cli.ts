#!/usr/bin/env node
import type { Rect } from "@nativium/core/internal/a11y";
import type { AppConfig } from "@nativium/core/internal/build";
import type { DevEvent, Device } from "@nativium/core/internal/dev";
import type { DevServer } from "@nativium/vite/integration";
import {
  Controller,
  HeadlessHost,
  isOp,
  OPS,
  projectToken,
  savedToken,
  shareToken,
  withToken,
} from "@nativium/core/internal/dev";
import { nativeApi } from "@nativium/vite/integration";
import { findRunner } from "@nativium/vite/internal/integrations";
import { scaffold } from "create-nativium";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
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
  startActivity,
  targets,
} from "./devices.ts";
import { doctor, report, system } from "./doctor.ts";
import { DEV_ACTIVITY, host } from "./hosts.ts";
import { buildIosDevApp } from "./ios.ts";
import { hasNativeCode, hasSpecs } from "./link.ts";
import {
  connectLink,
  installOnIphone,
  iphoneStamp,
  lanAddress,
  launchOnIphone,
  onHost,
  phoneDevAppId,
  pickTeam,
  qrCode,
  recordInstall,
} from "./phones.ts";
import {
  findServer,
  projectServers,
  recordServer,
  stopWithParent,
  takenPort,
} from "./servers.ts";
import { devStamp, rebuildCommand } from "./stamp.ts";
import { artifact, submitAndroid, submitIos } from "./submit.ts";
import { symbolicate } from "./symbolicate.ts";
import { screenshot, verify } from "./verify.ts";
import { WebDevice } from "./web.ts";

const SMOKE_TIMEOUT = 600_000;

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
    const isNative = hasSpecs(root);
    return NATIVE.map((platform) => devAppId(root, platform, isNative));
  } catch {
    return [];
  }
}

function useSavedToken(root: string): void {
  const token = savedToken(root);
  if (token != null) shareToken(token);
}

function server(port: string | undefined): { root: string; url: string } {
  const found =
    port == null
      ? findServer(process.cwd())
      : { root: process.cwd(), url: `http://localhost:${port}/` };
  useSavedToken(found.root);
  return found;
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
  build?: () => Promise<string>,
): Promise<void> {
  if (installed === shell.stamp) return;
  const { checkout } = host(platform);
  if (checkout != null && build == null) {
    const app = hasNativeCode(shell.linked)
      ? path.relative(checkout, shell.root)
      : undefined;
    throw new Error(
      `the dev app on ${device} ${installed === "" ? "is missing or predates source stamps" : "was built from older core, host, or app native sources"}; rebuild it with \`${rebuildCommand(platform, device, app)}\``,
    );
  }
  print(`Building the dev app for ${device}`);
  await install(
    build == null
      ? platform === "ios"
        ? await buildIosDevApp(shell)
        : await buildAndroidDevApp(shell)
      : await build(),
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

async function launchIphone(
  url: string,
  device: NativeDevice,
  config: AppConfig,
  team: string | undefined,
): Promise<void> {
  const root = process.cwd();
  const shell = await devShell(root, "ios", config);
  const signer = await pickTeam(
    stdout,
    team,
    shell.linked.ios.settings?.DEVELOPMENT_TEAM,
  );
  const phone = {
    ...shell,
    id: phoneDevAppId(
      devAppId(root, "ios", hasNativeCode(shell.linked)),
      signer,
    ),
  };
  await ensureDevApp(
    "ios",
    phone,
    device.name,
    await iphoneStamp(stdout, root, device.id, phone.id),
    async (app) => {
      print(`Installing the dev app on ${device.name}`);
      await installOnIphone(stdout, device.id, app);
      recordInstall(
        root,
        device.id,
        phone.id,
        devStamp("ios", phone.linked, root),
      );
    },
    async () => buildIosDevApp(phone, { udid: device.id, team: signer }),
  );
  await launchOnIphone(stdout, device.id, phone.id, url, device.name);
}

async function launchIos(
  url: string,
  device: NativeDevice,
  config: AppConfig,
): Promise<void> {
  if (!device.running) await run("xcrun", ["simctl", "boot", device.id]);
  const shell = await devShell(process.cwd(), "ios", config);
  const storeKit = config.native?.ios?.storeKit;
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
    ...(storeKit == null
      ? []
      : ["-nativiumStoreKit", path.resolve(shell.root, storeKit)]),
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
  await run(
    "adb",
    startActivity(serial, `${shell.id}/${DEV_ACTIVITY}`, {
      nativiumServer: url,
      nativiumDevice: device.name,
    }),
  );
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
  host: string | undefined,
): Promise<DevServer> {
  const server = await createServer({
    root,
    mode: "development",
    server: {
      ...(port != null && { port: Number(port), strictPort: true }),
      ...(host != null && { host }),
    },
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

function printConnect(url: string): void {
  const link = connectLink(withToken(url));
  print(
    `\n${qrCode(link)}\n  ➜  Phone:   ${url}\n     Scan the code with the camera of a phone that has the dev app, or open ${link}\n`,
  );
}

function localAddress(
  isAsked: boolean,
  devices: Array<NativeDevice>,
): string | null {
  const isLan =
    isAsked ||
    devices.some(
      (device) => device.isPhone === true && device.platform === "ios",
    );
  if (!isLan) return null;
  const address = lanAddress();
  if (address == null)
    throw new Error(
      "this computer has no local network address, so a phone can't reach the dev server; connect to Wi-Fi or Ethernet",
    );
  return address;
}

async function serve(
  root: string,
  port: string | undefined,
  isLan: boolean,
): Promise<DevServer> {
  const runner = await findRunner(root);
  const listen = isLan ? "0.0.0.0" : undefined;
  if (runner == null) return serveVite(root, port, listen);
  const server = await runner.dev(root, {
    port: port == null ? undefined : Number(port),
    ...(listen != null && { host: listen }),
  });
  print(`  ➜  Local:   ${server.origin}`);
  return server;
}

async function launch(
  device: NativeDevice,
  url: string,
  phoneURL: string | null,
  config: AppConfig,
  team: string | undefined,
): Promise<void> {
  if (device.platform === "android") return launchAndroid(url, device, config);
  if (device.isPhone === true)
    return launchIphone(phoneURL ?? url, device, config, team);
  return launchIos(url, device, config);
}

type Started = {
  root: string;
  url: string;
  expected: number;
  close: () => Promise<void>;
};

async function startDev(
  names: Array<string>,
  on: Array<string>,
  port: string | undefined,
  { team, lan }: { team: string | undefined; lan: boolean },
): Promise<Started> {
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
  const address = localAddress(lan, devices);
  const root = process.cwd();
  const taken = port == null ? null : await takenPort(Number(port));
  if (taken != null) throw new Error(taken);
  shareToken(projectToken(root));
  const server = await serve(root, port, address != null);
  const url = server.origin;
  const phoneURL = address == null ? null : onHost(url, address);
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
      await launch(
        device,
        withToken(url),
        phoneURL == null ? null : withToken(phoneURL),
        server.api.config,
        team,
      );
    if (phoneURL != null) printConnect(phoneURL);
  } catch (error) {
    await close();
    throw error;
  }
  const expected =
    devices.length + (headless == null ? 0 : 1) + (web == null ? 0 : 1);
  return { root, url, expected, close };
}

async function dev(
  names: Array<string>,
  on: Array<string>,
  port: string | undefined,
  options: { team: string | undefined; lan: boolean },
): Promise<void> {
  const started: { close?: () => Promise<void> } = {};
  const stop = async (): Promise<void> => {
    await started.close?.();
    process.exit(0);
  };
  process.once("SIGINT", () => void stop());
  process.once("SIGTERM", () => void stop());
  stopWithParent(() => void stop());
  const { close } = await startDev(names, on, port, options);
  started.close = close;
}

async function readyState(
  controller: Controller,
  device: Device,
): Promise<unknown> {
  try {
    return await controller.drive("eval", ["document.readyState"], device.id);
  } catch {
    return null;
  }
}

async function readyDevices(
  controller: Controller,
  expected: number,
): Promise<Array<Device>> {
  const deadline = Date.now() + SMOKE_TIMEOUT;
  while (Date.now() < deadline) {
    const devices = await controller.devices();
    const states = await Promise.all(
      devices.map(async (device) => readyState(controller, device)),
    );
    if (
      devices.length >= expected &&
      states.every((state) => state === "complete")
    )
      return devices;
    await delay(500);
  }
  throw new Error(
    `no app finished loading within ${SMOKE_TIMEOUT / 1000} seconds`,
  );
}

async function smoke(
  names: Array<string>,
  on: Array<string>,
  port: string | undefined,
  options: { team: string | undefined; lan: boolean },
): Promise<number> {
  const started = await startDev(
    names.length === 0 && on.length === 0 ? ["headless"] : names,
    on,
    port,
    options,
  );
  try {
    const controller = await Controller.connect(started.url);
    try {
      await readyDevices(controller, Math.max(started.expected, 1));
      await delay(1000);
      const problems = await verify(
        controller,
        started.root,
        [],
        projectApps(started.root),
      );
      return problems === 0 ? 0 : 1;
    } finally {
      controller.close();
    }
  } finally {
    await started.close();
  }
}

async function smokeAndExit(...args: Parameters<typeof smoke>): Promise<never> {
  let code = 1;
  try {
    code = await smoke(...args);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
  }
  if (process.stdout.writableNeedDrain) await once(process.stdout, "drain");
  process.exit(code);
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

async function submit(
  [platform, file]: Array<string>,
  key: string | undefined,
  issuer: string | undefined,
): Promise<void> {
  if (key == null || (platform !== "ios" && platform !== "android"))
    throw new Error(
      "usage: nativium submit <ios|android> [file] --key <file> [--issuer <id>]",
    );
  const upload = file ?? artifact(process.cwd(), platform);
  if (platform === "android") return submitAndroid(upload, { key }, print);
  if (issuer == null)
    throw new Error(
      "nativium submit ios needs --issuer, the issuer ID shown above the keys in App Store Connect",
    );
  return submitIos(upload, { key, issuer }, print);
}

async function devicesOf(url: string): Promise<Array<Device>> {
  try {
    const controller = await Controller.connect(url);
    const devices = await controller.devices();
    controller.close();
    return devices;
  } catch {
    return [];
  }
}

async function listProcesses(isJson: boolean): Promise<void> {
  const { root, servers } = projectServers(process.cwd());
  useSavedToken(root);
  const listed = await Promise.all(
    servers.map(async (entry) => ({
      ...entry,
      devices: await devicesOf(entry.url),
    })),
  );
  if (isJson) {
    print(JSON.stringify({ root, servers: listed }, null, 2));
    return;
  }
  if (listed.length === 0) print("no dev server is running here");
  for (const { url, pid, started, devices } of listed) {
    print(`${url} (pid ${pid}, started ${new Date(started).toISOString()})`);
    for (const device of devices)
      print(`  ${device.name} (${device.platform})`);
  }
}

function describeEvent(event: DevEvent): string {
  const { name } = event.device;
  switch (event.type) {
    case "connect":
    case "disconnect": {
      return `${name} (${event.device.platform}) ${event.type}ed`;
    }
    case "log": {
      return [`[${name}] ${event.text}`, event.frame]
        .filter((part) => part != null)
        .join("\n");
    }
    case "update": {
      return event.kind === "full-reload"
        ? `[${name}] full reload`
        : `[${name}] hot update: ${event.paths.join(", ")}`;
    }
  }
}

async function followEvents(
  port: string | undefined,
  isJson: boolean,
): Promise<void> {
  const controller = await Controller.connect(server(port).url);
  controller.subscribe((event) => {
    print(isJson ? JSON.stringify(event) : describeEvent(event));
  });
  await controller.closed();
}

async function checkSetup(
  rest: Array<string>,
  isJson: boolean,
): Promise<number> {
  const platforms = rest.filter(
    (platform): platform is NativePlatform =>
      platform === "ios" || platform === "android",
  );
  if (platforms.length !== rest.length)
    throw new Error("usage: nativium doctor [ios] [android]");
  const checks = await doctor(
    system(),
    platforms.length === 0 ? undefined : platforms,
  );
  const isOk = checks.every((check) => check.status !== "error");
  process.stdout.write(
    isJson
      ? `${JSON.stringify({ ok: isOk, checks }, null, 2)}\n`
      : report(checks),
  );
  return isOk ? 0 : 1;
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
    case "smoke": {
      return smokeAndExit(rest, values.on ?? [], values.port, {
        team: values.team,
        lan: values.lan,
      });
    }
    case "dev": {
      await dev(rest, values.on ?? [], values.port, {
        team: values.team,
        lan: values.lan,
      });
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
    case "doctor": {
      return checkSetup(rest, values.json);
    }
    case "ps": {
      await listProcesses(values.json);
      return 0;
    }
    case "events": {
      await followEvents(values.port, values.json);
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
        debugKey: values["debug-key"],
        buildNumber: values["build-number"],
        driver: values.driver,
        mode: values.mode,
        sequence: values.sequence,
      });
      for (const output of outputs) print(output);
      return exit();
    }
    case "update": {
      if (values.key == null)
        throw new Error("usage: nativium update [ios|android] --key <file>");
      if (values.driver)
        throw new Error(
          "an update goes to your users, so it can't include the driver; leave out --driver, or pass it to `nativium build`",
        );
      print(
        await update(process.cwd(), readFileSync(values.key, "utf8"), {
          platform: rest[0],
          mode: values.mode,
          sequence: values.sequence,
        }),
      );
      return exit();
    }
    case "submit": {
      await submit(rest, values.key, values.issuer);
      return 0;
    }
    case "create": {
      process.stdout.write(
        scaffold(rest, {
          template: values.template,
          tailwind: values.tailwind,
          preflight: values.preflight,
          ui: values.ui,
        }),
      );
      return 0;
    }
    case "symbolicate": {
      const [file] = rest;
      const stack = readFileSync(file ?? 0, "utf8");
      process.stdout.write(symbolicate(stack, process.cwd()));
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
